//! Pure checked arithmetic and risk-cap invariants for the Kindred `kLP` Vault.
//!
//! All share/asset conversions use checked `u128` intermediates and round DOWN
//! (against the user entering or exiting the vault), preserving ERC-4626-style
//! share-value monotonicity and preventing dust/rounding extraction.

pub const BPS_DENOMINATOR: u16 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VaultMathError {
    ZeroAmount,
    ZeroShares,
    ZeroAssetsOut,
    ZeroSupply,
    InsufficientShares,
    InvalidVaultState,
    InvalidBpsConfig,
    AllocationCapExceeded,
    MathOverflow,
}

/// Validates vault basis-point configuration:
/// - `reserve_target_bps <= 10_000`
/// - `jupiter_weight_bps + kamino_weight_bps == 10_000`
pub fn validate_vault_bps(
    reserve_target_bps: u16,
    jupiter_weight_bps: u16,
    kamino_weight_bps: u16,
) -> Result<(), VaultMathError> {
    if reserve_target_bps > BPS_DENOMINATOR {
        return Err(VaultMathError::InvalidBpsConfig);
    }
    let weight_sum = jupiter_weight_bps
        .checked_add(kamino_weight_bps)
        .ok_or(VaultMathError::InvalidBpsConfig)?;
    if weight_sum != BPS_DENOMINATOR {
        return Err(VaultMathError::InvalidBpsConfig);
    }
    Ok(())
}

/// Computes total vault assets (`idle reserve + deployed $PREDICT pm-AMM principal`).
pub fn compute_total_assets(
    reserve_balance: u64,
    deployed_pm_amm_usdc: u64,
) -> Result<u64, VaultMathError> {
    reserve_balance
        .checked_add(deployed_pm_amm_usdc)
        .ok_or(VaultMathError::MathOverflow)
}

/// Computes `kLP` shares to mint for a collateral deposit of `amount`.
///
/// Formula:
/// - Bootstrap (`klp_supply == 0`): `shares = amount` (1:1 at 6 decimals)
/// - Active (`klp_supply > 0`): `shares = floor(amount * klp_supply / total_assets)`
///
/// Rounds DOWN against the depositor and rejects zero-share mints.
pub fn compute_deposit_shares(
    amount: u64,
    total_assets: u64,
    klp_supply: u64,
) -> Result<u64, VaultMathError> {
    if amount == 0 {
        return Err(VaultMathError::ZeroAmount);
    }
    if klp_supply == 0 {
        return Ok(amount);
    }
    if total_assets == 0 {
        return Err(VaultMathError::InvalidVaultState);
    }

    let numerator = (amount as u128)
        .checked_mul(klp_supply as u128)
        .ok_or(VaultMathError::MathOverflow)?;
    let shares_u128 = numerator
        .checked_div(total_assets as u128)
        .ok_or(VaultMathError::MathOverflow)?;
    let shares = u64::try_from(shares_u128).map_err(|_| VaultMathError::MathOverflow)?;

    if shares == 0 {
        return Err(VaultMathError::ZeroShares);
    }
    Ok(shares)
}

/// Computes collateral (`mUSDC`/`USDC`) returned when burning `klp_shares`.
///
/// Formula:
/// - `usdc_out = floor(klp_shares * total_assets / klp_supply)`
///
/// Rounds DOWN against the withdrawer and rejects zero-asset redemptions.
pub fn compute_withdraw_assets(
    klp_shares: u64,
    total_assets: u64,
    klp_supply: u64,
) -> Result<u64, VaultMathError> {
    if klp_shares == 0 {
        return Err(VaultMathError::ZeroAmount);
    }
    if klp_supply == 0 {
        return Err(VaultMathError::ZeroSupply);
    }
    if klp_shares > klp_supply {
        return Err(VaultMathError::InsufficientShares);
    }

    let numerator = (klp_shares as u128)
        .checked_mul(total_assets as u128)
        .ok_or(VaultMathError::MathOverflow)?;
    let assets_u128 = numerator
        .checked_div(klp_supply as u128)
        .ok_or(VaultMathError::MathOverflow)?;
    let assets_out = u64::try_from(assets_u128).map_err(|_| VaultMathError::MathOverflow)?;

    if assets_out == 0 {
        return Err(VaultMathError::ZeroAssetsOut);
    }
    Ok(assets_out)
}

/// Enforces the hard on-chain risk cap before deploying reserve collateral into `$PREDICT` pm-AMM.
///
/// Invariant:
/// `(deployed_pm_amm_usdc + allocate_amount) * 10_000 <= total_assets * (10_000 - reserve_target_bps)`
///
/// For the canonical 75%/25% vault (`reserve_target_bps = 7500`), total deployed principal
/// can NEVER exceed 25.00% of `total_assets`. Returns the checked `new_deployed` total.
pub fn check_allocation_cap(
    deployed_pm_amm_usdc: u64,
    allocate_amount: u64,
    total_assets: u64,
    reserve_target_bps: u16,
) -> Result<u64, VaultMathError> {
    if allocate_amount == 0 {
        return Err(VaultMathError::ZeroAmount);
    }
    if reserve_target_bps > BPS_DENOMINATOR {
        return Err(VaultMathError::InvalidBpsConfig);
    }

    let new_deployed = deployed_pm_amm_usdc
        .checked_add(allocate_amount)
        .ok_or(VaultMathError::MathOverflow)?;
    let max_deploy_bps = (BPS_DENOMINATOR - reserve_target_bps) as u128;

    let lhs = (new_deployed as u128)
        .checked_mul(BPS_DENOMINATOR as u128)
        .ok_or(VaultMathError::MathOverflow)?;
    let rhs = (total_assets as u128)
        .checked_mul(max_deploy_bps)
        .ok_or(VaultMathError::MathOverflow)?;

    if lhs > rhs {
        return Err(VaultMathError::AllocationCapExceeded);
    }

    Ok(new_deployed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_bps_config_bounds() {
        assert_eq!(validate_vault_bps(7_500, 7_000, 3_000), Ok(()));
        assert_eq!(validate_vault_bps(0, 10_000, 0), Ok(()));
        assert_eq!(validate_vault_bps(10_000, 0, 10_000), Ok(()));
        assert_eq!(
            validate_vault_bps(10_001, 7_000, 3_000),
            Err(VaultMathError::InvalidBpsConfig)
        );
        assert_eq!(
            validate_vault_bps(7_500, 7_000, 3_001),
            Err(VaultMathError::InvalidBpsConfig)
        );
        assert_eq!(
            validate_vault_bps(7_500, u16::MAX, 1),
            Err(VaultMathError::InvalidBpsConfig)
        );
    }

    #[test]
    fn rejects_zero_inputs_and_invalid_states() {
        assert_eq!(
            compute_deposit_shares(0, 1_000_000, 1_000_000),
            Err(VaultMathError::ZeroAmount)
        );
        assert_eq!(
            compute_deposit_shares(0, 0, 0),
            Err(VaultMathError::ZeroAmount)
        );
        // Supply > 0 while total_assets == 0 must fail cleanly (no div-by-zero).
        assert_eq!(
            compute_deposit_shares(1_000, 0, 1_000),
            Err(VaultMathError::InvalidVaultState)
        );
        // Deposit too small to mint 1 raw share when NAV > 1.
        assert_eq!(
            compute_deposit_shares(1, 2_000_000, 1_000_000),
            Err(VaultMathError::ZeroShares)
        );

        assert_eq!(
            compute_withdraw_assets(0, 1_000_000, 1_000_000),
            Err(VaultMathError::ZeroAmount)
        );
        assert_eq!(
            compute_withdraw_assets(100, 1_000_000, 0),
            Err(VaultMathError::ZeroSupply)
        );
        assert_eq!(
            compute_withdraw_assets(1_000_001, 1_000_000, 1_000_000),
            Err(VaultMathError::InsufficientShares)
        );
        // Burning 1 share when total_assets < supply rounds down to 0 -> rejected.
        assert_eq!(
            compute_withdraw_assets(1, 500_000, 1_000_000),
            Err(VaultMathError::ZeroAssetsOut)
        );
    }

    #[test]
    fn bootstrap_deposit_is_exact_one_to_one() {
        assert_eq!(compute_deposit_shares(100_000_000, 0, 0), Ok(100_000_000));
        assert_eq!(compute_deposit_shares(1, 0, 0), Ok(1));
        assert_eq!(compute_deposit_shares(u64::MAX, 0, 0), Ok(u64::MAX));
    }

    #[test]
    fn rounding_down_anti_inflation_roundtrip_invariant() {
        // Property test across diverse vault states and deposit sizes:
        // Depositing `amount` and immediately withdrawing the minted `shares`
        // must NEVER return more collateral than deposited, AND must never decrease
        // existing shareholders' NAV per share.
        let initial_states: &[(u64, u64)] = &[
            (1_000_000, 1_000_000),
            (100_500_000, 100_000_000),      // NAV = 1.005
            (137_123_457, 99_999_989),       // prime-like NAV > 1
            (1_000_000_003, 777_777_777),    // high TVL non-divisible
            (500_000, 999_999),              // NAV < 1 edge case
            (10_000_000_000_000, 9_123_456_789_011), // $10M scale
        ];
        let deposits: &[u64] = &[
            1,
            2,
            7,
            999,
            1_000_000,
            12_345_678,
            100_000_000,
            999_999_999,
        ];

        for &(assets, supply) in initial_states {
            for &amount in deposits {
                let Ok(shares) = compute_deposit_shares(amount, assets, supply) else {
                    // Rejecting ZeroShares is always safe.
                    continue;
                };
                let new_assets = assets.checked_add(amount).unwrap();
                let new_supply = supply.checked_add(shares).unwrap();

                // Existing shareholders' NAV must not drop: new_assets / new_supply >= assets / supply
                assert!(
                    (new_assets as u128) * (supply as u128)
                        >= (assets as u128) * (new_supply as u128),
                    "deposit diluted NAV: assets={assets}, supply={supply}, amount={amount}, shares={shares}"
                );

                // Immediate round-trip withdrawal must never profit the depositor.
                match compute_withdraw_assets(shares, new_assets, new_supply) {
                    Ok(out) => {
                        assert!(
                            out <= amount,
                            "roundtrip extracted profit! out={out} > amount={amount} (assets={assets}, supply={supply})"
                        );
                        let after_assets = new_assets - out;
                        let after_supply = new_supply - shares;
                        // Remaining vault NAV stays >= original NAV.
                        assert!(
                            (after_assets as u128) * (supply as u128)
                                >= (assets as u128) * (after_supply as u128),
                            "withdraw diluted remaining NAV"
                        );
                    }
                    Err(VaultMathError::ZeroAssetsOut) => {}
                    Err(e) => panic!("unexpected withdraw error: {e:?}"),
                }
            }
        }
    }

    #[test]
    fn yield_harvest_strictly_raises_nav_monotonicity() {
        let mut total_assets: u64 = 0;
        let mut supply: u64 = 0;

        // Depositor A puts in 100 mUSDC -> gets 100 kLP
        let dep_a = 100_000_000u64;
        let shares_a = compute_deposit_shares(dep_a, total_assets, supply).unwrap();
        assert_eq!(shares_a, 100_000_000);
        total_assets += dep_a;
        supply += shares_a;

        // Harvest 0.50 mUSDC yield -> assets = 100.50 mUSDC, supply unchanged at 100 kLP
        let yield_1 = 500_000u64;
        total_assets += yield_1;

        // Depositor A's redemption value increased from 100.00 to 100.50 mUSDC
        let a_redeem = compute_withdraw_assets(shares_a, total_assets, supply).unwrap();
        assert_eq!(a_redeem, 100_500_000);

        // Depositor B deposits 100 mUSDC at NAV 1.005 -> receives fewer shares than A
        let dep_b = 100_000_000u64;
        let shares_b = compute_deposit_shares(dep_b, total_assets, supply).unwrap();
        assert!(shares_b < shares_a, "later depositor after yield must receive fewer shares");
        // floor(100_000_000 * 100_000_000 / 100_500_000) = 99_502_487
        assert_eq!(shares_b, 99_502_487);
        total_assets += dep_b;
        supply += shares_b;

        // Harvest another 2.00 mUSDC yield
        total_assets += 2_000_000;

        // Both A and B redeem strictly more than their deposits
        let a_final = compute_withdraw_assets(shares_a, total_assets, supply).unwrap();
        let b_final = compute_withdraw_assets(shares_b, total_assets, supply).unwrap();
        assert!(a_final > dep_a);
        assert!(b_final > dep_b);
        // Vault never pays out more than total_assets
        assert!(a_final + b_final <= total_assets);
    }

    #[test]
    fn u64_max_overflow_safety() {
        // Compute total assets overflow
        assert_eq!(
            compute_total_assets(u64::MAX, 1),
            Err(VaultMathError::MathOverflow)
        );
        assert_eq!(compute_total_assets(u64::MAX, 0), Ok(u64::MAX));

        // u64::MAX deposit/withdraw with matching supply & assets (no u128 overflow!)
        assert_eq!(
            compute_deposit_shares(u64::MAX, u64::MAX, u64::MAX),
            Ok(u64::MAX)
        );
        assert_eq!(
            compute_withdraw_assets(u64::MAX, u64::MAX, u64::MAX),
            Ok(u64::MAX)
        );

        // When shares would exceed u64::MAX (supply > total_assets and huge deposit), return MathOverflow
        assert_eq!(
            compute_deposit_shares(u64::MAX, 1, u64::MAX),
            Err(VaultMathError::MathOverflow)
        );

        // Allocation cap at u64::MAX total assets: exact 25% of u64::MAX (floor) succeeds, +1 fails.
        let quarter_max = (u64::MAX as u128 * 2_500 / 10_000) as u64;
        assert_eq!(
            check_allocation_cap(0, quarter_max, u64::MAX, 7_500),
            Ok(quarter_max)
        );
        assert_eq!(
            check_allocation_cap(0, quarter_max + 1, u64::MAX, 7_500),
            Err(VaultMathError::AllocationCapExceeded)
        );
        // Overflow in deployed + allocate_amount is caught cleanly
        assert_eq!(
            check_allocation_cap(u64::MAX, 1, u64::MAX, 0),
            Err(VaultMathError::MathOverflow)
        );
    }

    #[test]
    fn enforces_exact_25_percent_allocation_cap_boundary() {
        let total_assets = 100_000_000u64; // 100 mUSDC
        let reserve_target_bps = 7_500u16; // 75% reserve => 25% max pm-AMM

        // Zero amount rejected
        assert_eq!(
            check_allocation_cap(0, 0, total_assets, reserve_target_bps),
            Err(VaultMathError::ZeroAmount)
        );

        // Exact 25.00% (25_000_000 raw units) succeeds
        assert_eq!(
            check_allocation_cap(0, 25_000_000, total_assets, reserve_target_bps),
            Ok(25_000_000)
        );

        // 25.00% + 1 raw unit (25_000_001) MUST FAIL
        assert_eq!(
            check_allocation_cap(0, 25_000_001, total_assets, reserve_target_bps),
            Err(VaultMathError::AllocationCapExceeded)
        );

        // Multi-step allocations: 20 mUSDC then 5 mUSDC succeeds, +1 raw unit fails
        let after_first =
            check_allocation_cap(0, 20_000_000, total_assets, reserve_target_bps).unwrap();
        assert_eq!(after_first, 20_000_000);
        let after_second =
            check_allocation_cap(after_first, 5_000_000, total_assets, reserve_target_bps).unwrap();
        assert_eq!(after_second, 25_000_000);
        assert_eq!(
            check_allocation_cap(after_second, 1, total_assets, reserve_target_bps),
            Err(VaultMathError::AllocationCapExceeded)
        );

        // Non-divisible TVL: 100_000_001 * 2500 / 10000 = 25_000_000.25 -> 25_000_000 ok, 25_000_001 fails
        assert_eq!(
            check_allocation_cap(0, 25_000_000, 100_000_001, reserve_target_bps),
            Ok(25_000_000)
        );
        assert_eq!(
            check_allocation_cap(0, 25_000_001, 100_000_001, reserve_target_bps),
            Err(VaultMathError::AllocationCapExceeded)
        );

        // 100% reserve (10_000 bps) forbids any allocation
        assert_eq!(
            check_allocation_cap(0, 1, total_assets, 10_000),
            Err(VaultMathError::AllocationCapExceeded)
        );

        // 0% reserve (0 bps) allows up to 100% of total_assets, rejects total_assets + 1
        assert_eq!(
            check_allocation_cap(0, total_assets, total_assets, 0),
            Ok(total_assets)
        );
        assert_eq!(
            check_allocation_cap(0, total_assets + 1, total_assets, 0),
            Err(VaultMathError::AllocationCapExceeded)
        );
    }
}
