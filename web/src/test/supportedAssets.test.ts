import { describe, it, expect } from "vitest";
import {
  deriveXrpFiatRate,
  getCashAssetsForNetwork,
  getFiatRateForAsset,
  getSupportedAssetById,
} from "@/data/supportedAssets";

const codes = (chain: "xrpl" | "base", direction?: "onramp" | "offramp") =>
  getCashAssetsForNetwork(chain, direction).map((a) => a.code);

describe("cash assets by direction", () => {
  it("offers XRP and RLUSD when buying on XRPL", () => {
    expect(codes("xrpl", "onramp")).toEqual(["RLUSD", "XRP"]);
  });

  it("offers only RLUSD when selling on XRPL", () => {
    expect(codes("xrpl", "offramp")).toEqual(["RLUSD"]);
  });

  it("leaves Base assets unchanged in both directions", () => {
    expect(codes("base", "onramp")).toEqual(["USDC", "USDT"]);
    expect(codes("base", "offramp")).toEqual(["USDC", "USDT"]);
  });
});

describe("getFiatRateForAsset", () => {
  const xrp = getSupportedAssetById("xrp-xrpl");
  const rlusd = getSupportedAssetById("rlusd-xrpl");

  it("uses xrp_rate for XRP", () => {
    expect(getFiatRateForAsset(xrp, { rlusd_rate: 3800, xrp_rate: 9500 })).toBe(9500);
  });

  it("never falls back to a stablecoin rate for XRP", () => {
    expect(getFiatRateForAsset(xrp, { rlusd_rate: 3800 })).toBe(0);
  });

  it("still prices RLUSD from rlusd_rate", () => {
    expect(getFiatRateForAsset(rlusd, { rlusd_rate: 3800 })).toBe(3800);
  });
});

describe("deriveXrpFiatRate", () => {
  it("multiplies the fiat/RLUSD rate by the RLUSD/XRP DEX price", () => {
    expect(deriveXrpFiatRate(3800, 2.5)).toBe(9500);
  });

  it("returns 0 when either input is missing", () => {
    expect(deriveXrpFiatRate(3800, null)).toBe(0);
    expect(deriveXrpFiatRate(undefined, 2.5)).toBe(0);
    expect(deriveXrpFiatRate(3800, 0)).toBe(0);
  });
});
