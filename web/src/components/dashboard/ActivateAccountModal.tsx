import { useCallback, useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Check, Loader2, Wallet, ShieldCheck, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { walletApi } from "@/services/api";
import { xrplService } from "@/services/xrplService";
import { useXRPLWallet } from "@/contexts/XRPLWalletContext";
import { cn } from "@/lib/utils";

interface ActivateAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called after funding and/or the trustline succeed, to refresh balances. */
  onActivated?: () => void;
}

type StepState = "idle" | "running" | "done" | "error";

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
  const [activationAmount, setActivationAmount] = useState<number | null>(null);

  const [fundState, setFundState] = useState<StepState>("idle");
  const [fundDetail, setFundDetail] = useState<string>("");
  const [trustState, setTrustState] = useState<StepState>("idle");
  const [trustDetail, setTrustDetail] = useState<string>("");

  const refresh = useCallback(async () => {
    if (!isConnected || !address) return;
    setIsChecking(true);
    try {
      const res = await walletApi.getXrplActivationStatus(address);
      const data = res.data;
      setActivated(data?.activated ?? null);
      setActivationAmount(data?.activation_amount_xrp ?? null);
      if (data?.activated === true) setFundState("done");
    } catch (e) {
      console.error("Failed to read activation status:", e);
      setActivated(null);
    } finally {
      setIsChecking(false);
    }

    // An unfunded account can't hold a trustline, so this is only meaningful once
    // the address exists — a failure here just leaves the state unknown.
    try {
      const issuer = xrplService.getRLUSDIssuer();
      const has = await xrplService.hasTrustline(address, "RLUSD", issuer);
      setHasTrustline(has);
      if (has) setTrustState("done");
    } catch {
      setHasTrustline(null);
    }
  }, [isConnected, address]);

  useEffect(() => {
    if (!isOpen) return;
    setFundState("idle");
    setFundDetail("");
    setTrustState("idle");
    setTrustDetail("");
    refresh();
  }, [isOpen, refresh]);

  const fundAccount = async (): Promise<boolean> => {
    if (!address) return false;
    setFundState("running");
    setFundDetail("");
    try {
      const res = await walletApi.activateXrplAccount(address);
      const data = res.data;
      if (data?.already_active) {
        setFundDetail("Account was already on the ledger.");
      } else if (data?.already_funded) {
        setFundDetail("The reserve for this address was already sent.");
      } else if (data?.funded) {
        setFundDetail(
          `Funded with ${data.amount_xrp} XRP${data.hash ? ` · ${data.hash.slice(0, 12)}…` : ""}`
        );
      }
      setFundState("done");
      setActivated(true);
      return true;
    } catch (e: unknown) {
      // The API client has already surfaced a toast for this; just record it inline.
      const message =
        (e as { message?: string })?.message || "Could not fund your account. Please try again.";
      setFundState("error");
      setFundDetail(message);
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
      const message =
        (e as { message?: string })?.message || "Could not add the RLUSD trustline.";
      setTrustState("error");
      setTrustDetail(message);
      toast.error(message);
      return false;
    }
  };

  const runActivation = async () => {
    if (!isConnected || !address) {
      toast.error("Connect your XRPL wallet first.");
      return;
    }

    // Step 1 — make sure the address exists on ledger (skip when it already does).
    if (activated !== true) {
      const funded = await fundAccount();
      if (!funded) return;
    } else {
      setFundState("done");
    }

    // Step 2 — the trustline is signed by the user's own wallet.
    if (hasTrustline !== true) {
      const ok = await addTrustline();
      if (!ok) return;
    } else {
      setTrustState("done");
    }

    toast.success("Your account is ready to receive XRP and RLUSD.");
    onActivated?.();
  };

  const isBusy = fundState === "running" || trustState === "running";
  const allDone = fundState === "done" && trustState === "done";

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
            <h2 className="text-xl font-bold text-foreground">Activate account</h2>
            <button
              onClick={onClose}
              disabled={isBusy}
              className="p-2 text-muted-foreground hover:text-foreground transition-colors rounded-lg hover:bg-muted disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            <p className="text-sm text-muted-foreground">
              A new XRPL address has to hold a small XRP reserve before it exists on the
              ledger, and a little more before it can hold RLUSD. We&apos;ll cover that
              reserve for you and set up the RLUSD trustline.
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
                          : `Not yet on the ledger — activation sends about ${
                              activationAmount ?? "1.7"
                            } XRP.`}
                      </p>
                    )
                  )}
                </div>

                <div className="space-y-5">
                  <StepRow
                    index={1}
                    title="Fund the reserve"
                    description="We send the XRP your address needs to exist on the ledger."
                    state={fundState}
                    detail={fundDetail}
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
              disabled={!isConnected || isBusy}
              className="w-full h-12"
            >
              {isBusy ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {fundState === "running" ? "Funding your account…" : "Waiting for your wallet…"}
                </span>
              ) : allDone ? (
                "Done"
              ) : (
                <span className="inline-flex items-center gap-2">
                  <Wallet className="w-4 h-4" />
                  Activate account
                </span>
              )}
            </Button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
