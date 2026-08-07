import { useCallback, useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Check, Loader2, ShieldCheck, AlertCircle, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { PhoneInput } from "@/components/ui/phone-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import {
  walletApi,
  paymentMethodApi,
  type PaymentMethod as ApiPaymentMethod,
  type SupportedCurrency,
  type DepositRequestResponse,
} from "@/services/api";
import { xrplService } from "@/services/xrplService";
import { useXRPLWallet } from "@/contexts/XRPLWalletContext";
import { deriveXrpFiatRate, getFiatRateForAsset, getSupportedAssetById } from "@/data/supportedAssets";
import { XRPL_SOURCE_TAG } from "@/lib/xrplConfig";
import { cn } from "@/lib/utils";

interface ActivateAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called once the account is funded and/or the trustline is set. */
  onActivated?: () => void;
}

type StepState = "idle" | "running" | "done" | "error";

const XRP_ASSET = getSupportedAssetById("xrp-xrpl");

function StepRow({
  index,
  title,
  description,
  state,
  detail,
}: {
  index: number;
  title: string;
  description: string;
  state: StepState;
  detail?: string;
}) {
  return (
    <div className="flex gap-3">
      <div
        className={cn(
          "w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-sm font-semibold",
          state === "done" && "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300",
          state === "running" && "bg-primary/15 text-primary",
          state === "error" && "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
          state === "idle" && "bg-muted text-muted-foreground"
        )}
      >
        {state === "done" ? (
          <Check className="w-4 h-4" />
        ) : state === "running" ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : state === "error" ? (
          <AlertCircle className="w-4 h-4" />
        ) : (
          index
        )}
      </div>
      <div className="min-w-0">
        <p className="font-medium text-sm text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
        {detail && (
          <p
            className={cn(
              "text-xs mt-1 break-words",
              state === "error" ? "text-red-600 dark:text-red-400" : "text-muted-foreground"
            )}
          >
            {detail}
          </p>
        )}
      </div>
    </div>
  );
}

export const ActivateAccountModal = ({
  isOpen,
  onClose,
  onActivated,
}: ActivateAccountModalProps) => {
  const { isConnected, address } = useXRPLWallet();

  const [isChecking, setIsChecking] = useState(false);
  const [activated, setActivated] = useState<boolean | null>(null);
  const [hasTrustline, setHasTrustline] = useState<boolean | null>(null);
  const [requiredXrp, setRequiredXrp] = useState<number | null>(null);

  const [buyState, setBuyState] = useState<StepState>("idle");
  const [buyDetail, setBuyDetail] = useState("");
  const [trustState, setTrustState] = useState<StepState>("idle");
  const [trustDetail, setTrustDetail] = useState("");
  const [payInInstructions, setPayInInstructions] = useState<DepositRequestResponse | null>(null);

  // Payment details for the mobile-money purchase
  const [currencies, setCurrencies] = useState<SupportedCurrency[]>([]);
  const [currencyId, setCurrencyId] = useState("");
  const [paymentMethods, setPaymentMethods] = useState<ApiPaymentMethod[]>([]);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState("");
  const [phone, setPhone] = useState("");
  const [rlusdPerXrp, setRlusdPerXrp] = useState<number | null>(null);

  const selectedCurrency = currencies.find((c) => c.id === currencyId);

  // XRP is not a dollar peg: fall back to the DEX price when the API has no xrp_rate.
  const apiRate = getFiatRateForAsset(XRP_ASSET, selectedCurrency);
  const derivedRate = deriveXrpFiatRate(selectedCurrency?.rlusd_rate, rlusdPerXrp);
  const rate = apiRate > 0 ? apiRate : derivedRate;
  const feePercent = selectedCurrency?.fee_percent ?? 1;

  /**
   * Fiat to charge so that, after the percentage fee, the user nets exactly the
   * XRP the ledger requires. This inverts the deposit modal's fiat -> crypto maths.
   */
  const fiatAmount = useMemo(() => {
    if (!requiredXrp || rate <= 0) return null;
    const net = requiredXrp * rate;
    const gross = net / (1 - feePercent / 100);
    return Math.ceil(gross);
  }, [requiredXrp, rate, feePercent]);

  const refresh = useCallback(async () => {
    if (!isConnected || !address) return;
    setIsChecking(true);
    try {
      const res = await walletApi.getXrplActivationStatus(address);
      setActivated(res.data?.activated ?? null);
      setRequiredXrp(res.data?.activation_amount_xrp ?? null);
      if (res.data?.activated === true) setBuyState("done");
    } catch (e) {
      console.error("Failed to read activation status:", e);
      setActivated(null);
    } finally {
      setIsChecking(false);
    }

    try {
      const issuer = xrplService.getRLUSDIssuer();
      const has = await xrplService.hasTrustline(address, "RLUSD", issuer);
      setHasTrustline(has);
      if (has) setTrustState("done");
    } catch {
      // An unfunded address has no trustlines to read; leave the state unknown.
      setHasTrustline(null);
    }
  }, [isConnected, address]);

  useEffect(() => {
    if (!isOpen) return;
    setBuyState("idle");
    setBuyDetail("");
    setTrustState("idle");
    setTrustDetail("");
    setPayInInstructions(null);
    refresh();
  }, [isOpen, refresh]);

  useEffect(() => {
    if (!isOpen) return;
    walletApi
      .getSupportedCurrencies()
      .then((res) => {
        if (res.data?.length) {
          setCurrencies(res.data);
          setCurrencyId((id) => (id && res.data!.some((c) => c.id === id) ? id : res.data![0].id));
        }
      })
      .catch((e) => console.error("getSupportedCurrencies failed", e));

    paymentMethodApi
      .getUserPaymentMethods("MOBILE")
      .then((res) => setPaymentMethods(res.data ?? []))
      .catch((e) => console.error("getUserPaymentMethods failed", e));
  }, [isOpen]);

  // Only needed when the API publishes no xrp_rate for the chosen currency.
  useEffect(() => {
    if (!isOpen || apiRate > 0) {
      setRlusdPerXrp(null);
      return;
    }
    let cancelled = false;
    xrplService
      .getXrpRlusdPrice()
      .then((price) => {
        if (!cancelled) setRlusdPerXrp(price > 0 ? price : null);
      })
      .catch(() => {
        if (!cancelled) setRlusdPerXrp(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, apiRate]);

  useEffect(() => {
    const pm = paymentMethods.find((p) => p.id === selectedPaymentMethod);
    if (pm?.phone_number) setPhone(pm.phone_number);
  }, [selectedPaymentMethod, paymentMethods]);

  const buyActivationXrp = async (): Promise<boolean> => {
    if (!address || !requiredXrp || !fiatAmount || !selectedCurrency) return false;
    const phoneNumber = phone.replace(/\s/g, "").replace(/\D/g, "");
    if (!phoneNumber) {
      toast.error("Enter the mobile money number to pay from.");
      return false;
    }

    setBuyState("running");
    setBuyDetail("");
    try {
      const res = await walletApi.depositRequest({
        amount: String(fiatAmount),
        currency: selectedCurrency.symbol,
        account_number: phoneNumber,
        destination_address: address,
        amount_crypto: requiredXrp,
        amount_xrp: requiredXrp,
        asset: "XRP",
        chain: "xrpl",
        narration: "Account activation",
        source_tag: XRPL_SOURCE_TAG,
      });

      const data = res.data as DepositRequestResponse;
      if (res.status === 200 && data?.phone) {
        setPayInInstructions(data);
        setBuyDetail(`Approve the ${selectedCurrency.symbol} ${fiatAmount.toLocaleString()} prompt on your phone.`);
        // The XRP lands only after the user approves, so this step is not done yet.
        setBuyState("running");
        toast.success("A payment prompt has been sent to your phone.");
        return false;
      }
      setBuyState("error");
      setBuyDetail(res.message || "Could not start the purchase.");
      return false;
    } catch (e: unknown) {
      // The API client already toasts; record the reason inline.
      const message = (e as { message?: string })?.message || "Could not start the purchase.";
      setBuyState("error");
      setBuyDetail(message);
      return false;
    }
  };

  const addTrustline = async (): Promise<boolean> => {
    if (!address) return false;
    setTrustState("running");
    setTrustDetail("");
    try {
      const result = await xrplService.ensureRlusdTrustline(address);
      if (!result.ok) {
        setTrustState("error");
        setTrustDetail(result.reason || "Trustline was not created.");
        toast.error(result.reason || "Trustline was not created.");
        return false;
      }
      setTrustState("done");
      setHasTrustline(true);
      setTrustDetail("RLUSD trustline is set.");
      return true;
    } catch (e: unknown) {
      const message = (e as { message?: string })?.message || "Could not add the RLUSD trustline.";
      setTrustState("error");
      setTrustDetail(message);
      toast.error(message);
      return false;
    }
  };

  /** Re-check the ledger after the user says they've approved the payment. */
  const confirmFunded = async () => {
    await refresh();
    if (activated) {
      setBuyState("done");
      setPayInInstructions(null);
      onActivated?.();
    } else {
      toast.info("The XRP hasn't arrived yet. Give it a moment and check again.");
    }
  };

  const runActivation = async () => {
    if (!isConnected || !address) {
      toast.error("Connect your XRPL wallet first.");
      return;
    }
    if (activated !== true) {
      const done = await buyActivationXrp();
      if (!done) return;
    }
    if (hasTrustline !== true) {
      const ok = await addTrustline();
      if (!ok) return;
    }
    toast.success("Your account is ready to receive XRP and RLUSD.");
    onActivated?.();
  };

  const isBusy = buyState === "running" || trustState === "running";
  const allDone = buyState === "done" && trustState === "done";
  const awaitingPayment = payInInstructions != null && !activated;
  const canBuy = Boolean(fiatAmount && selectedCurrency && phone);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex justify-end">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={isBusy ? undefined : onClose}
          className="absolute inset-0 bg-foreground/40 backdrop-blur-sm"
        />
        <motion.div
          initial={{ x: "100%" }}
          animate={{ x: 0 }}
          exit={{ x: "100%" }}
          transition={{ type: "spring", damping: 25, stiffness: 200 }}
          className="relative bg-card h-full w-full max-w-md shadow-2xl border-l border-border flex flex-col"
        >
          <div className="flex items-center justify-between p-6 border-b border-border">
            <div>
              <h2 className="text-xl font-bold text-foreground">Activate account</h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Buy the XRP your address needs, then add RLUSD
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-2 text-muted-foreground hover:text-foreground transition-colors rounded-lg hover:bg-muted"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <p className="text-sm text-muted-foreground">
              A new XRPL address only exists once it holds a small XRP reserve, and it
              needs a little more before it can hold RLUSD. Buy that XRP with mobile
              money, then approve the RLUSD trustline in your wallet.
            </p>

            {!isConnected ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/40 dark:bg-amber-900/20 p-4">
                <p className="text-sm text-amber-800 dark:text-amber-200">
                  Connect your XRPL wallet to activate your account.
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-border bg-muted/40 p-4 space-y-1">
                  <p className="text-xs text-muted-foreground">Your XRPL address</p>
                  <p className="text-sm font-mono text-foreground break-all">{address}</p>
                  {isChecking ? (
                    <p className="text-xs text-muted-foreground inline-flex items-center gap-2 pt-1">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Checking the ledger…
                    </p>
                  ) : (
                    activated != null && (
                      <p className="text-xs text-muted-foreground pt-1">
                        {activated
                          ? "This address is already on the ledger."
                          : `Not yet on the ledger — it needs ${requiredXrp ?? "…"} XRP.`}
                      </p>
                    )
                  )}
                </div>

                {activated === false && (
                  <div className="space-y-4">
                    <div>
                      <Label className="text-sm">Pay with</Label>
                      <Select value={currencyId} onValueChange={setCurrencyId}>
                        <SelectTrigger className="mt-1.5">
                          <SelectValue placeholder="Select currency" />
                        </SelectTrigger>
                        <SelectContent>
                          {currencies.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.symbol} — {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {paymentMethods.length > 0 && (
                      <div>
                        <Label className="text-sm">Saved number</Label>
                        <Select
                          value={selectedPaymentMethod}
                          onValueChange={setSelectedPaymentMethod}
                        >
                          <SelectTrigger className="mt-1.5">
                            <SelectValue placeholder="Select a saved number" />
                          </SelectTrigger>
                          <SelectContent>
                            {paymentMethods.map((pm) => (
                              <SelectItem key={pm.id} value={pm.id}>
                                {pm.phone_number}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    <div>
                      <Label className="text-sm">Mobile money number</Label>
                      <PhoneInput value={phone} onChange={setPhone} className="mt-1.5" />
                    </div>

                    <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-1">
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">You receive</span>
                        <span className="font-semibold text-foreground">
                          {requiredXrp ?? "…"} XRP
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">You pay</span>
                        <span className="font-semibold text-foreground">
                          {fiatAmount != null && selectedCurrency
                            ? `${selectedCurrency.symbol} ${fiatAmount.toLocaleString()}`
                            : "…"}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground pt-1">
                        Includes the {feePercent}% fee. The XRP is delivered to the address above.
                      </p>
                    </div>
                  </div>
                )}

                {awaitingPayment && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50 dark:border-blue-900/40 dark:bg-blue-900/20 p-4 flex gap-3">
                    <Smartphone className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm text-blue-800 dark:text-blue-200">
                        Approve the prompt on your phone. Once the XRP arrives, check again
                        to continue.
                      </p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-2"
                        onClick={confirmFunded}
                        disabled={isChecking}
                      >
                        {isChecking ? (
                          <span className="inline-flex items-center gap-2">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            Checking…
                          </span>
                        ) : (
                          "I've paid — check again"
                        )}
                      </Button>
                    </div>
                  </div>
                )}

                <div className="space-y-5">
                  <StepRow
                    index={1}
                    title="Buy the reserve in XRP"
                    description="Pay with mobile money; the XRP lands at your address."
                    state={buyState}
                    detail={buyDetail}
                  />
                  <StepRow
                    index={2}
                    title="Add the RLUSD trustline"
                    description="You'll approve this in your wallet. It lets the address hold RLUSD."
                    state={trustState}
                    detail={trustDetail}
                  />
                </div>

                {allDone && (
                  <div className="rounded-xl border border-green-200 bg-green-50 dark:border-green-900/40 dark:bg-green-900/20 p-4 flex gap-3">
                    <ShieldCheck className="w-5 h-5 text-green-600 dark:text-green-400 shrink-0" />
                    <p className="text-sm text-green-800 dark:text-green-200">
                      Your account is active and can receive both XRP and RLUSD.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="p-6 border-t border-border">
            <Button
              onClick={allDone ? onClose : runActivation}
              disabled={
                !isConnected || isBusy || (activated === false && !canBuy) || awaitingPayment
              }
              className="w-full h-12"
            >
              {isBusy ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {buyState === "running" ? "Sending payment prompt…" : "Waiting for your wallet…"}
                </span>
              ) : allDone ? (
                "Done"
              ) : activated === false ? (
                "Buy XRP & activate"
              ) : (
                "Add RLUSD trustline"
              )}
            </Button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
