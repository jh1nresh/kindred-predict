//! # Kindred `kLP` Vault (`kindred_klp_vault`)
//!
//! Minimal, auditable ERC-4626-style Solana Anchor 0.32.1 vault that holds collateral
//! (`mUSDC` on Devnet / `USDC` on Mainnet), mints/burns 6-decimal `kLP` SPL share tokens,
//! and enforces a hard on-chain 75%/25% risk cap when deploying reserve collateral into
//! `$PREDICT` (`pm-AMM`, `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `invoke_signed` CPI.
//!
//! ## Program & PDA Layout
//! - Program ID (Devnet): `3RU7K3ZJvJsWcg6EFcbt25U6csFcbh9kPghk1b5xNonW`
//! - `$PREDICT` Program ID: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
//! - PDAs:
//!   - `vault_state`:      `[b"klp_vault", collateral_mint]`
//!   - `vault_signer`:     `[b"klp_signer", vault_state]` (zero-data SystemAccount)
//!   - `klp_mint`:         `[b"klp_mint", vault_state]` (SPL Mint, 6 decimals, mint_authority = `vault_signer`)
//!   - `vault_collateral`: `[b"klp_collateral", vault_state]` (SPL TokenAccount, authority = `vault_signer`)
//!
//! ## `VaultState` Borsh Layout (177 bytes total)
//! | Offset    | Size | Field                     | Type     |
//! |-----------|------|---------------------------|----------|
//! | `0..8`    | 8    | Anchor discriminator      | `[u8;8]` |
//! | `8..40`   | 32   | `authority`               | `Pubkey` |
//! | `40..72`  | 32   | `collateral_mint`         | `Pubkey` |
//! | `72..104` | 32   | `klp_mint`                | `Pubkey` |
//! | `104..136`| 32   | `vault_collateral`        | `Pubkey` |
//! | `136..138`| 2    | `reserve_target_bps`      | `u16 LE` |
//! | `138..140`| 2    | `jupiter_weight_bps`      | `u16 LE` |
//! | `140..142`| 2    | `kamino_weight_bps`       | `u16 LE` |
//! | `142..150`| 8    | `deployed_pm_amm_usdc`    | `u64 LE` |
//! | `150..158`| 8    | `total_yield_accrued_usdc`| `u64 LE` |
//! | `158..166`| 8    | `total_deposits_count`    | `u64 LE` |
//! | `166..174`| 8    | `total_allocations_count` | `u64 LE` |
//! | `174..175`| 1    | `paused`                  | `bool`   |
//! | `175..176`| 1    | `bump`                    | `u8`     |
//! | `176..177`| 1    | `signer_bump`             | `u8`     |
//!
//! ## Anchor 8-Byte Discriminators
//! - `account:VaultState`          : `[228, 196, 82, 165, 98, 210, 235, 152]`
//! - `global:initialize_vault`     : `[48, 191, 163, 44, 71, 129, 63, 164]`
//! - `global:deposit`              : `[242, 35, 198, 137, 82, 225, 242, 182]`
//! - `global:withdraw`             : `[183, 18, 70, 156, 148, 109, 161, 34]`
//! - `global:allocate_to_pm_amm`   : `[217, 106, 58, 227, 208, 134, 95, 229]`
//! - `global:record_yield_harvest` : `[228, 3, 191, 176, 156, 233, 203, 116]`

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::system_program;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount, Transfer};

pub mod math;
use math::{
    check_allocation_cap, compute_deposit_shares, compute_total_assets, compute_withdraw_assets,
    validate_vault_bps, VaultMathError,
};

declare_id!("3RU7K3ZJvJsWcg6EFcbt25U6csFcbh9kPghk1b5xNonW");

/// Canonical `$PREDICT` (`pm-AMM`) Program ID on Solana Devnet & Mainnet.
pub const PM_AMM_PROGRAM_ID: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");

/// Anchor instruction discriminator for `$PREDICT` `deposit_liquidity(amount: u64)`.
pub const PM_AMM_DEPOSIT_LIQUIDITY_DISCRIMINATOR: [u8; 8] = [245, 99, 59, 25, 151, 71, 233, 249];

/// Minimum SOL lamports maintained on the zero-data `vault_signer` PDA so `$PREDICT`
/// `init_if_needed` on `lp_position` never fails due to insufficient rent payer balance.
pub const VAULT_SIGNER_MIN_LAMPORTS: u64 = 10_000_000; // 0.01 SOL

pub const KLP_DECIMALS: u8 = 6;

pub const VAULT_SEED: &[u8] = b"klp_vault";
pub const SIGNER_SEED: &[u8] = b"klp_signer";
pub const KLP_MINT_SEED: &[u8] = b"klp_mint";
pub const COLLATERAL_SEED: &[u8] = b"klp_collateral";
pub const PM_AMM_LP_SEED: &[u8] = b"lp";

#[program]
pub mod kindred_klp_vault {
    use super::*;

    /// Initializes the `kLP` vault state, zero-data `vault_signer` PDA, 6-decimal `klp_mint`,
    /// and `vault_collateral` token account for a given 6-decimal collateral mint (`mUSDC`/`USDC`).
    pub fn initialize_vault(
        ctx: Context<InitializeVault>,
        reserve_target_bps: u16,
        jupiter_weight_bps: u16,
        kamino_weight_bps: u16,
    ) -> Result<()> {
        validate_vault_bps(reserve_target_bps, jupiter_weight_bps, kamino_weight_bps)
            .map_err(map_math_error)?;
        require!(
            ctx.accounts.collateral_mint.decimals == KLP_DECIMALS,
            KlpVaultError::InvalidCollateralDecimals
        );
        require!(
            ctx.accounts.vault_signer.data_is_empty(),
            KlpVaultError::InvalidVaultSigner
        );

        top_up_vault_signer(
            &ctx.accounts.authority.to_account_info(),
            &ctx.accounts.vault_signer.to_account_info(),
            &ctx.accounts.system_program.to_account_info(),
        )?;

        let vault = &mut ctx.accounts.vault_state;
        vault.authority = ctx.accounts.authority.key();
        vault.collateral_mint = ctx.accounts.collateral_mint.key();
        vault.klp_mint = ctx.accounts.klp_mint.key();
        vault.vault_collateral = ctx.accounts.vault_collateral.key();
        vault.reserve_target_bps = reserve_target_bps;
        vault.jupiter_weight_bps = jupiter_weight_bps;
        vault.kamino_weight_bps = kamino_weight_bps;
        vault.deployed_pm_amm_usdc = 0;
        vault.total_yield_accrued_usdc = 0;
        vault.total_deposits_count = 0;
        vault.total_allocations_count = 0;
        vault.paused = false;
        vault.bump = ctx.bumps.vault_state;
        vault.signer_bump = ctx.bumps.vault_signer;

        Ok(())
    }

    /// Permissionless collateral deposit: transfers `amount` of collateral into `vault_collateral`
    /// and mints ERC-4626 floor-rounded `kLP` shares to `user_klp`.
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        let vault = &mut ctx.accounts.vault_state;
        require!(!vault.paused, KlpVaultError::VaultPaused);
        require!(amount > 0, KlpVaultError::ZeroAmount);

        let total_assets = compute_total_assets(
            ctx.accounts.vault_collateral.amount,
            vault.deployed_pm_amm_usdc,
        )
        .map_err(map_math_error)?;

        let shares = compute_deposit_shares(amount, total_assets, ctx.accounts.klp_mint.supply)
            .map_err(map_math_error)?;

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user_collateral.to_account_info(),
                    to: ctx.accounts.vault_collateral.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
        )?;

        let vault_key = vault.key();
        let signer_seeds: &[&[&[u8]]] = &[&[SIGNER_SEED, vault_key.as_ref(), &[vault.signer_bump]]];

        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.klp_mint.to_account_info(),
                    to: ctx.accounts.user_klp.to_account_info(),
                    authority: ctx.accounts.vault_signer.to_account_info(),
                },
                signer_seeds,
            ),
            shares,
        )?;

        vault.total_deposits_count = vault
            .total_deposits_count
            .checked_add(1)
            .ok_or(KlpVaultError::MathOverflow)?;

        Ok(())
    }

    /// Permissionless share redemption: burns `klp_shares` and transfers floor-rounded collateral
    /// from idle `vault_collateral` back to `user_collateral`.
    pub fn withdraw(ctx: Context<Withdraw>, klp_shares: u64) -> Result<()> {
        let vault = &ctx.accounts.vault_state;
        require!(!vault.paused, KlpVaultError::VaultPaused);
        require!(klp_shares > 0, KlpVaultError::ZeroAmount);

        let idle_reserve = ctx.accounts.vault_collateral.amount;
        let total_assets =
            compute_total_assets(idle_reserve, vault.deployed_pm_amm_usdc).map_err(map_math_error)?;

        let usdc_out =
            compute_withdraw_assets(klp_shares, total_assets, ctx.accounts.klp_mint.supply)
                .map_err(map_math_error)?;

        require!(
            usdc_out <= idle_reserve,
            KlpVaultError::InsufficientIdleLiquidity
        );

        token::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.klp_mint.to_account_info(),
                    from: ctx.accounts.user_klp.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            klp_shares,
        )?;

        let vault_key = vault.key();
        let signer_seeds: &[&[&[u8]]] = &[&[SIGNER_SEED, vault_key.as_ref(), &[vault.signer_bump]]];

        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault_collateral.to_account_info(),
                    to: ctx.accounts.user_collateral.to_account_info(),
                    authority: ctx.accounts.vault_signer.to_account_info(),
                },
                signer_seeds,
            ),
            usdc_out,
        )?;

        Ok(())
    }

    /// Authority-only risk-capped CPI into `$PREDICT` (`pm-AMM`) `deposit_liquidity`.
    ///
    /// Enforces:
    /// - `pm_amm_program` == `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
    /// - Hard on-chain risk cap: `(deployed + amount) * 10_000 <= total_assets * (10_000 - reserve_target_bps)`
    /// - Zero-data `vault_signer` PDA acts as CPI signer & rent payer for `lp_position`
    /// - Exact post-CPI collateral delta (`reserve_before - reserve_after == amount`)
    pub fn allocate_to_pm_amm(ctx: Context<AllocateToPmAmm>, amount: u64) -> Result<()> {
        let vault = &mut ctx.accounts.vault_state;
        require!(!vault.paused, KlpVaultError::VaultPaused);
        require!(amount > 0, KlpVaultError::ZeroAmount);
        require!(
            ctx.accounts.pm_amm_program.executable,
            KlpVaultError::InvalidPmAmmProgram
        );
        require!(
            ctx.accounts.vault_signer.data_is_empty(),
            KlpVaultError::InvalidVaultSigner
        );

        let (expected_lp_position, _) = Pubkey::find_program_address(
            &[
                PM_AMM_LP_SEED,
                ctx.accounts.pm_amm_market.key().as_ref(),
                ctx.accounts.vault_signer.key().as_ref(),
            ],
            &PM_AMM_PROGRAM_ID,
        );
        require!(
            ctx.accounts.pm_amm_lp_position.key() == expected_lp_position,
            KlpVaultError::InvalidLpPositionPda
        );

        let reserve_before = ctx.accounts.vault_collateral.amount;
        require!(
            amount <= reserve_before,
            KlpVaultError::InsufficientIdleLiquidity
        );

        let total_assets = compute_total_assets(reserve_before, vault.deployed_pm_amm_usdc)
            .map_err(map_math_error)?;
        let new_deployed = check_allocation_cap(
            vault.deployed_pm_amm_usdc,
            amount,
            total_assets,
            vault.reserve_target_bps,
        )
        .map_err(map_math_error)?;

        top_up_vault_signer(
            &ctx.accounts.authority.to_account_info(),
            &ctx.accounts.vault_signer.to_account_info(),
            &ctx.accounts.system_program.to_account_info(),
        )?;

        let mut ix_data = Vec::with_capacity(16);
        ix_data.extend_from_slice(&PM_AMM_DEPOSIT_LIQUIDITY_DISCRIMINATOR);
        ix_data.extend_from_slice(&amount.to_le_bytes());

        let cpi_ix = Instruction {
            program_id: PM_AMM_PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(ctx.accounts.vault_signer.key(), true),
                AccountMeta::new(ctx.accounts.pm_amm_market.key(), false),
                AccountMeta::new_readonly(ctx.accounts.collateral_mint.key(), false),
                AccountMeta::new(ctx.accounts.pm_amm_vault.key(), false),
                AccountMeta::new(ctx.accounts.vault_collateral.key(), false),
                AccountMeta::new(ctx.accounts.pm_amm_lp_position.key(), false),
                AccountMeta::new_readonly(ctx.accounts.system_program.key(), false),
                AccountMeta::new_readonly(ctx.accounts.token_program.key(), false),
            ],
            data: ix_data,
        };

        let vault_key = vault.key();
        let signer_seeds: &[&[&[u8]]] = &[&[SIGNER_SEED, vault_key.as_ref(), &[vault.signer_bump]]];

        invoke_signed(
            &cpi_ix,
            &[
                ctx.accounts.vault_signer.to_account_info(),
                ctx.accounts.pm_amm_market.to_account_info(),
                ctx.accounts.collateral_mint.to_account_info(),
                ctx.accounts.pm_amm_vault.to_account_info(),
                ctx.accounts.vault_collateral.to_account_info(),
                ctx.accounts.pm_amm_lp_position.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
                ctx.accounts.token_program.to_account_info(),
                ctx.accounts.pm_amm_program.to_account_info(),
            ],
            signer_seeds,
        )?;

        ctx.accounts.vault_collateral.reload()?;
        let reserve_after = ctx.accounts.vault_collateral.amount;
        let spent = reserve_before
            .checked_sub(reserve_after)
            .ok_or(KlpVaultError::CpiBalanceMismatch)?;
        require!(spent == amount, KlpVaultError::CpiBalanceMismatch);

        vault.deployed_pm_amm_usdc = new_deployed;
        vault.total_allocations_count = vault
            .total_allocations_count
            .checked_add(1)
            .ok_or(KlpVaultError::MathOverflow)?;

        Ok(())
    }

    /// Authority-only yield harvest: transfers real collateral into `vault_collateral` without
    /// minting `kLP` shares, raising NAV per `kLP` monotonically for existing shareholders.
    pub fn record_yield_harvest(ctx: Context<RecordYieldHarvest>, yield_amount: u64) -> Result<()> {
        let vault = &mut ctx.accounts.vault_state;
        require!(!vault.paused, KlpVaultError::VaultPaused);
        require!(yield_amount > 0, KlpVaultError::ZeroAmount);

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.authority_collateral.to_account_info(),
                    to: ctx.accounts.vault_collateral.to_account_info(),
                    authority: ctx.accounts.authority.to_account_info(),
                },
            ),
            yield_amount,
        )?;

        vault.total_yield_accrued_usdc = vault
            .total_yield_accrued_usdc
            .checked_add(yield_amount)
            .ok_or(KlpVaultError::MathOverflow)?;

        Ok(())
    }
}

fn top_up_vault_signer<'info>(
    payer: &AccountInfo<'info>,
    vault_signer: &AccountInfo<'info>,
    system_program_info: &AccountInfo<'info>,
) -> Result<()> {
    let current = vault_signer.lamports();
    if current < VAULT_SIGNER_MIN_LAMPORTS {
        let needed = VAULT_SIGNER_MIN_LAMPORTS
            .checked_sub(current)
            .ok_or(KlpVaultError::MathOverflow)?;
        system_program::transfer(
            CpiContext::new(
                system_program_info.clone(),
                system_program::Transfer {
                    from: payer.clone(),
                    to: vault_signer.clone(),
                },
            ),
            needed,
        )?;
    }
    Ok(())
}

fn map_math_error(err: VaultMathError) -> Error {
    match err {
        VaultMathError::ZeroAmount => error!(KlpVaultError::ZeroAmount),
        VaultMathError::ZeroShares => error!(KlpVaultError::ZeroShares),
        VaultMathError::ZeroAssetsOut => error!(KlpVaultError::ZeroAssetsOut),
        VaultMathError::ZeroSupply => error!(KlpVaultError::ZeroSupply),
        VaultMathError::InsufficientShares => error!(KlpVaultError::InsufficientShares),
        VaultMathError::InvalidVaultState => error!(KlpVaultError::InvalidVaultState),
        VaultMathError::InvalidBpsConfig => error!(KlpVaultError::InvalidBpsConfig),
        VaultMathError::AllocationCapExceeded => error!(KlpVaultError::AllocationCapExceeded),
        VaultMathError::MathOverflow => error!(KlpVaultError::MathOverflow),
    }
}

#[account]
pub struct VaultState {
    pub authority: Pubkey,
    pub collateral_mint: Pubkey,
    pub klp_mint: Pubkey,
    pub vault_collateral: Pubkey,
    pub reserve_target_bps: u16,
    pub jupiter_weight_bps: u16,
    pub kamino_weight_bps: u16,
    pub deployed_pm_amm_usdc: u64,
    pub total_yield_accrued_usdc: u64,
    pub total_deposits_count: u64,
    pub total_allocations_count: u64,
    pub paused: bool,
    pub bump: u8,
    pub signer_bump: u8,
}

impl VaultState {
    /// 8-byte discriminator + 169-byte fixed Borsh payload = 177 bytes.
    pub const SPACE: usize = 8 + (32 * 4) + (2 * 3) + (8 * 4) + 3;
}

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(
        init,
        payer = authority,
        space = VaultState::SPACE,
        seeds = [VAULT_SEED, collateral_mint.key().as_ref()],
        bump
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    #[account(
        mut,
        seeds = [SIGNER_SEED, vault_state.key().as_ref()],
        bump
    )]
    pub vault_signer: SystemAccount<'info>,

    #[account(
        init,
        payer = authority,
        mint::decimals = KLP_DECIMALS,
        mint::authority = vault_signer,
        seeds = [KLP_MINT_SEED, vault_state.key().as_ref()],
        bump
    )]
    pub klp_mint: Box<Account<'info, Mint>>,

    #[account(
        init,
        payer = authority,
        token::mint = collateral_mint,
        token::authority = vault_signer,
        seeds = [COLLATERAL_SEED, vault_state.key().as_ref()],
        bump
    )]
    pub vault_collateral: Box<Account<'info, TokenAccount>>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, vault_state.collateral_mint.as_ref()],
        bump = vault_state.bump,
        has_one = collateral_mint,
        has_one = klp_mint,
        has_one = vault_collateral
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    #[account(
        seeds = [SIGNER_SEED, vault_state.key().as_ref()],
        bump = vault_state.signer_bump
    )]
    pub vault_signer: SystemAccount<'info>,

    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(mut)]
    pub klp_mint: Box<Account<'info, Mint>>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = vault_signer
    )]
    pub vault_collateral: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = user
    )]
    pub user_collateral: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = klp_mint,
        token::authority = user
    )]
    pub user_klp: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds = [VAULT_SEED, vault_state.collateral_mint.as_ref()],
        bump = vault_state.bump,
        has_one = collateral_mint,
        has_one = klp_mint,
        has_one = vault_collateral
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    #[account(
        seeds = [SIGNER_SEED, vault_state.key().as_ref()],
        bump = vault_state.signer_bump
    )]
    pub vault_signer: SystemAccount<'info>,

    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(mut)]
    pub klp_mint: Box<Account<'info, Mint>>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = vault_signer
    )]
    pub vault_collateral: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = user
    )]
    pub user_collateral: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = klp_mint,
        token::authority = user
    )]
    pub user_klp: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct AllocateToPmAmm<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, vault_state.collateral_mint.as_ref()],
        bump = vault_state.bump,
        has_one = authority,
        has_one = collateral_mint,
        has_one = vault_collateral
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    #[account(
        mut,
        seeds = [SIGNER_SEED, vault_state.key().as_ref()],
        bump = vault_state.signer_bump
    )]
    pub vault_signer: SystemAccount<'info>,

    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = vault_signer
    )]
    pub vault_collateral: Box<Account<'info, TokenAccount>>,

    /// CHECK: Pinned to canonical `$PREDICT` (`pm-AMM`) Program ID and verified executable in handler.
    #[account(constraint = pm_amm_program.key() == PM_AMM_PROGRAM_ID @ KlpVaultError::InvalidPmAmmProgram)]
    pub pm_amm_program: UncheckedAccount<'info>,

    /// CHECK: Verified owned by `PM_AMM_PROGRAM_ID` and validated by `$PREDICT` `deposit_liquidity` CPI.
    #[account(
        mut,
        constraint = *pm_amm_market.owner == PM_AMM_PROGRAM_ID @ KlpVaultError::InvalidPmAmmMarket
    )]
    pub pm_amm_market: UncheckedAccount<'info>,

    #[account(
        mut,
        token::mint = collateral_mint,
        constraint = pm_amm_vault.key() != vault_collateral.key() @ KlpVaultError::InvalidPmAmmVault
    )]
    pub pm_amm_vault: Box<Account<'info, TokenAccount>>,

    /// CHECK: Verified against PDA `[b"lp", pm_amm_market, vault_signer]` under `PM_AMM_PROGRAM_ID`.
    #[account(mut)]
    pub pm_amm_lp_position: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct RecordYieldHarvest<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [VAULT_SEED, vault_state.collateral_mint.as_ref()],
        bump = vault_state.bump,
        has_one = authority,
        has_one = collateral_mint,
        has_one = vault_collateral
    )]
    pub vault_state: Box<Account<'info, VaultState>>,

    #[account(
        seeds = [SIGNER_SEED, vault_state.key().as_ref()],
        bump = vault_state.signer_bump
    )]
    pub vault_signer: SystemAccount<'info>,

    pub collateral_mint: Box<Account<'info, Mint>>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = vault_signer
    )]
    pub vault_collateral: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        token::mint = collateral_mint,
        token::authority = authority
    )]
    pub authority_collateral: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

#[error_code]
pub enum KlpVaultError {
    #[msg("Vault is currently paused")]
    VaultPaused,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Deposit would mint zero kLP shares")]
    ZeroShares,
    #[msg("Withdrawal would return zero collateral")]
    ZeroAssetsOut,
    #[msg("Vault has zero kLP supply")]
    ZeroSupply,
    #[msg("Requested shares exceed total kLP supply")]
    InsufficientShares,
    #[msg("Insufficient idle collateral in vault reserve")]
    InsufficientIdleLiquidity,
    #[msg("Vault has non-zero supply with zero assets")]
    InvalidVaultState,
    #[msg("Invalid basis-point configuration")]
    InvalidBpsConfig,
    #[msg("Collateral mint must use 6 decimals")]
    InvalidCollateralDecimals,
    #[msg("Vault signer PDA must carry zero data")]
    InvalidVaultSigner,
    #[msg("Allocation exceeds hard on-chain reserve risk cap")]
    AllocationCapExceeded,
    #[msg("Target program is not canonical $PREDICT pm-AMM")]
    InvalidPmAmmProgram,
    #[msg("Market account is not owned by $PREDICT pm-AMM")]
    InvalidPmAmmMarket,
    #[msg("Invalid $PREDICT market collateral vault")]
    InvalidPmAmmVault,
    #[msg("LP position account does not match $PREDICT PDA")]
    InvalidLpPositionPda,
    #[msg("Post-CPI vault collateral debit did not match requested amount")]
    CpiBalanceMismatch,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}

#[cfg(test)]
mod layout_tests {
    use super::*;
    use anchor_lang::Discriminator;

    #[test]
    fn vault_state_borsh_offsets_match_documented_layout() {
        let authority = Pubkey::new_from_array([1u8; 32]);
        let collateral_mint = Pubkey::new_from_array([2u8; 32]);
        let klp_mint = Pubkey::new_from_array([3u8; 32]);
        let vault_collateral = Pubkey::new_from_array([4u8; 32]);

        let state = VaultState {
            authority,
            collateral_mint,
            klp_mint,
            vault_collateral,
            reserve_target_bps: 7_500,
            jupiter_weight_bps: 7_000,
            kamino_weight_bps: 3_000,
            deployed_pm_amm_usdc: 20_000_000,
            total_yield_accrued_usdc: 500_000,
            total_deposits_count: 7,
            total_allocations_count: 3,
            paused: true,
            bump: 254,
            signer_bump: 253,
        };

        let mut buf = Vec::new();
        state.try_serialize(&mut buf).expect("serialize VaultState");

        assert_eq!(VaultState::SPACE, 177);
        assert_eq!(buf.len(), 177);

        // 0..8: Account discriminator
        assert_eq!(&buf[0..8], &[228, 196, 82, 165, 98, 210, 235, 152]);
        assert_eq!(
            VaultState::DISCRIMINATOR,
            &[228, 196, 82, 165, 98, 210, 235, 152]
        );

        // 8..136: Four 32-byte Pubkeys
        assert_eq!(&buf[8..40], authority.as_ref());
        assert_eq!(&buf[40..72], collateral_mint.as_ref());
        assert_eq!(&buf[72..104], klp_mint.as_ref());
        assert_eq!(&buf[104..136], vault_collateral.as_ref());

        // 136..142: Three u16 LE bps values
        assert_eq!(u16::from_le_bytes(buf[136..138].try_into().unwrap()), 7_500);
        assert_eq!(u16::from_le_bytes(buf[138..140].try_into().unwrap()), 7_000);
        assert_eq!(u16::from_le_bytes(buf[140..142].try_into().unwrap()), 3_000);

        // 142..174: Four u64 LE counters/balances
        assert_eq!(
            u64::from_le_bytes(buf[142..150].try_into().unwrap()),
            20_000_000
        );
        assert_eq!(
            u64::from_le_bytes(buf[150..158].try_into().unwrap()),
            500_000
        );
        assert_eq!(u64::from_le_bytes(buf[158..166].try_into().unwrap()), 7);
        assert_eq!(u64::from_le_bytes(buf[166..174].try_into().unwrap()), 3);

        // 174..177: paused, bump, signer_bump
        assert_eq!(buf[174], 1);
        assert_eq!(buf[175], 254);
        assert_eq!(buf[176], 253);
    }

    #[test]
    fn instruction_discriminators_match_anchor_dispatch() {
        assert_eq!(
            instruction::InitializeVault::DISCRIMINATOR,
            &[48, 191, 163, 44, 71, 129, 63, 164]
        );
        assert_eq!(
            instruction::Deposit::DISCRIMINATOR,
            &[242, 35, 198, 137, 82, 225, 242, 182]
        );
        assert_eq!(
            instruction::Withdraw::DISCRIMINATOR,
            &[183, 18, 70, 156, 148, 109, 161, 34]
        );
        assert_eq!(
            instruction::AllocateToPmAmm::DISCRIMINATOR,
            &[217, 106, 58, 227, 208, 134, 95, 229]
        );
        assert_eq!(
            instruction::RecordYieldHarvest::DISCRIMINATOR,
            &[228, 3, 191, 176, 156, 233, 203, 116]
        );
    }

    #[test]
    fn pm_amm_constants_match_verified_spec() {
        assert_eq!(
            PM_AMM_PROGRAM_ID.to_string(),
            "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"
        );
        assert_eq!(
            PM_AMM_DEPOSIT_LIQUIDITY_DISCRIMINATOR,
            [245, 99, 59, 25, 151, 71, 233, 249]
        );
    }
}
