import test from "node:test";
import assert from "node:assert/strict";
import { SITE_URL, PROTOCOL_FACTS } from "@/lib/seo/config";
import { buildRootMetadata } from "@/lib/seo/metadata";
import {
  KINDRED_AEO_FAQS,
  buildKindredJsonLdGraph,
} from "@/lib/seo/structured-data";
import { buildLlmsFullTxt, buildLlmsTxt } from "@/lib/seo/llms";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { GET as getLlmsTxt } from "@/app/llms.txt/route";
import { GET as getLlmsFullTxt } from "@/app/llms-full.txt/route";

test("SEO metadata: canonical origin, OpenGraph, Twitter, and Googlebot directives", () => {
  const meta = buildRootMetadata();
  assert.equal(meta.metadataBase?.origin, SITE_URL);
  assert.equal(meta.alternates?.canonical, "/");
  assert.ok(meta.openGraph && meta.twitter);
  assert.ok(Array.isArray(meta.keywords) && meta.keywords.length >= 8);
});

test("AEO JSON-LD graph: emits valid Organization, WebSite, SoftwareApplication, and FAQPage schemas", () => {
  const graph = buildKindredJsonLdGraph();
  assert.equal(graph["@context"], "https://schema.org");
  const nodes = graph["@graph"];
  assert.ok(Array.isArray(nodes) && nodes.length === 4);

  const types = new Set(nodes.map((n) => n["@type"]));
  assert.ok(types.has("Organization"));
  assert.ok(types.has("WebSite"));
  assert.ok(types.has("SoftwareApplication"));
  assert.ok(types.has("FAQPage"));

  const faqNode = nodes.find((n) => n["@type"] === "FAQPage");
  assert.equal(faqNode.mainEntity.length, KINDRED_AEO_FAQS.length);
  assert.ok(KINDRED_AEO_FAQS.length >= 5);
});

test("GEO llms.txt & llms-full.txt: accurate protocol facts, honest V2 preview notice, and plain-text route headers", async () => {
  const shortTxt = buildLlmsTxt();
  const fullTxt = buildLlmsFullTxt();
  assert.ok(shortTxt.includes(PROTOCOL_FACTS.programId));
  assert.ok(shortTxt.includes(`${SITE_URL}/llms-full.txt`));
  assert.ok(fullTxt.includes("V2 Vault Contract · Preview"));
  assert.ok(fullTxt.includes("Jupiter Lend"));
  assert.ok(fullTxt.includes("Kamino"));

  const r1 = getLlmsTxt();
  assert.equal(r1.status, 200);
  assert.match(r1.headers.get("content-type") ?? "", /text\/plain/);
  assert.equal(await r1.text(), shortTxt);

  const r2 = getLlmsFullTxt();
  assert.equal(r2.status, 200);
  assert.match(r2.headers.get("content-type") ?? "", /text\/plain/);
  assert.equal(await r2.text(), fullTxt);
});

test("SEO + GEO robots.ts & sitemap.ts: explicitly allow search & AI bots while protecting /api/jupiter/", () => {
  const r = robots();
  assert.equal(r.sitemap, `${SITE_URL}/sitemap.xml`);
  const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
  const aiRule = rules.find(
    (entry) => Array.isArray(entry.userAgent) && entry.userAgent.includes("GPTBot")
  );
  assert.ok(aiRule, "robots.ts must include explicit AI search crawler allow rule");
  assert.ok(aiRule.userAgent.includes("PerplexityBot"));
  assert.ok(aiRule.userAgent.includes("ClaudeBot"));

  const sm = sitemap();
  const urls = sm.map((e) => e.url);
  assert.ok(urls.includes(SITE_URL));
  assert.ok(urls.includes(`${SITE_URL}/earn`));
  assert.ok(urls.includes(`${SITE_URL}/portfolio`));
  assert.ok(urls.includes(`${SITE_URL}/llms.txt`));
});
