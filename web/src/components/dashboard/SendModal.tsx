import { useState, useEffect, useRef, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Loader2, AlertCircle, Smartphone, Wallet, ChevronLeft, Plus, ArrowRight, Send, Landmark, Copy, Check, Clock, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PhoneInput } from "@/components/ui/phone-input";
import { toast } from "sonner";
import { walletApi, paymentMethodApi, paymentTypeApi, PaymentMethod as ApiPaymentMethod, type RlusdPayoutResponse } from "@/services/api";
import { xrplService } from "@/services/xrplService";
import { baseService } from "@/services/baseService";
import { exchangeRates, getCurrencyById, SEND_RECEIVE_CURRENCIES, type Currency } from "@/data/currencies";
import { ChainAssetPicker } from "@/components/dashboard/ChainAssetPicker";
import {
  SUPPORTED_ASSETS,
  getSupportedAssetById,
  BASE_USDC_CONTRACT,
  BASE_USDT_CONTRACT,
} from "@/data/supportedAssets";
import { useSelectedChain } from "@/contexts/SelectedChainContext";
import { useAuth } from "@/contexts/AuthContext";
import { useXRPLWallet } from "@/contexts/XRPLWalletContext";
import { useEVMWallet } from "@/contexts/EVMWalletContext";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AmountWithCurrency } from "@/components/ui/amount-with-currency";
import { Badge } from "@/components/ui/badge";
import { AssetAmountItem } from "@/components/dashboard/AmountItem";
import { CurrencyCombobox } from "@/components/dashboard/CurrencyCombobox";
import { loadFavorites, saveFavorites, type XrplFavorite } from "@/components/dashboard/SendCryptoModal";
import { RecipientInput } from "@/components/dashboard/RecipientInput";
import type { DirectoryResolution } from "@/services/api";
import { AddPaymentMethodModal } from "@/components/dashboard/AddPaymentMethodModal";
import { AddXRPLAddressModal } from "@/components/dashboard/AddXRPLAddressModal";

interface SendModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  /** Payout currency from home dropdown: ugx, kes, tzs */
  initialPayoutCurrency?: string;
}

interface SavedContact {
  id: string;
  name: string;
  phone: string;
  network?: string;
}

type SendMode = "" | "offramp" | "crypto";

const DEFAULT_OFFRAMP_FEE_PERCENT = 0.5;

const xrplDefaultAsset =
  SUPPORTED_ASSETS.find((a) => a.chain === "xrpl" && a.code === "RLUSD") ??
  SUPPORTED_ASSETS.find((a) => a.chain === "xrpl")!;

const PAYOUT_CURRENCY_MAP: Record<string, string> = { ugx: "UGX", kes: "KES", tzs: "TZS" };

/** Copy-to-clipboard button used for the offramp deposit address and destination tag. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(value);
        setCopied(true);
        toast.success(`${label} copied`);
        setTimeout(() => setCopied(false), 2000);
      }}
      className="p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors shrink-0"
      title={`Copy ${label}`}
    >
      {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
    </button>
  );
}

export const SendModal = ({ isOpen, onClose, onSuccess }: SendModalProps) => {
  const { user } = useAuth();
  const { isConnected, address, connectWallet, network: xrplNetwork } = useXRPLWallet();
  const { isConnected: evmConnected, address: evmAddress } = useEVMWallet();
  const userCurrency = user?.currency || "UGX";

  const [payoutCurrencyId, setPayoutCurrencyId] = useState<string>("ugx");
  const payoutCurrency = PAYOUT_CURRENCY_MAP[payoutCurrencyId] || userCurrency;
  const payoutCurrencyInfo = getCurrencyById(payoutCurrencyId);

  const [recipient, setRecipient] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<string>("");
  const [addPaymentMethodOpen, setAddPaymentMethodOpen] = useState(false);
  const [receiverType, setReceiverType] = useState<"saved" | "onetime">("saved");
  const [paymentMethods, setPaymentMethods] = useState<ApiPaymentMethod[]>([]);
  const {
    selectedChain,
    selectedAsset: selectedOfframpAsset,
    walletConnected: walletConnectedForOfframp,
    walletAddress,
  } = useSelectedChain();
  const [offrampAmount, setOfframpAmount] = useState("");
  const [fiatAmount, setFiatAmount] = useState("");
  const [offrampFeePercent, setOfframpFeePercent] = useState(DEFAULT_OFFRAMP_FEE_PERCENT);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingPaymentMethods, setIsLoadingPaymentMethods] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  // XRPL offramp without a connected wallet: show deposit address + tag QR for manual send
  const [payoutQR, setPayoutQR] = useState<RlusdPayoutResponse | null>(null);
  const [showTagQR, setShowTagQR] = useState(false);
  const sendCancelledRef = useRef(false);
  const SEND_TIMEOUT_MS = 90000; // 90s – user may need time to approve in GemWallet

  // Send mode: "" = choose offramp vs crypto, "offramp" = mobile/bank, "crypto" = send to address
  const [sendMode, setSendMode] = useState<SendMode>("");
  // Crypto send: assets filtered to only those with a connected wallet
  const cryptoSendAssets = useMemo(
    () =>
      SUPPORTED_ASSETS.filter(
        (a) =>
          (a.chain === "xrpl" && isConnected) ||
          (a.chain === "base" && evmConnected)
      ),
    [isConnected, evmConnected]
  );
  const defaultCryptoAsset =
    cryptoSendAssets[0] ?? xrplDefaultAsset;

  const [cryptoAssetId, setCryptoAssetId] = useState<string>(defaultCryptoAsset.id);
  const selectedCryptoAsset =
    getSupportedAssetById(cryptoAssetId) ?? defaultCryptoAsset;
  const [cryptoAmount, setCryptoAmount] = useState("");
  const [favorites, setFavorites] = useState<XrplFavorite[]>([]);
  const [selectedFavoriteId, setSelectedFavoriteId] = useState<string>("");
  const [customAddress, setCustomAddress] = useState("");
  const [useCustomAddress, setUseCustomAddress] = useState(false);
  // Set by RecipientInput once a typed address or tag has been looked up.
  const [resolvedRecipient, setResolvedRecipient] = useState<DirectoryResolution | null>(null);
  const [cryptoShowPreview, setCryptoShowPreview] = useState(false);
  const [saveAddressModalOpen, setSaveAddressModalOpen] = useState(false);
  const [saveAddressInitialAddress, setSaveAddressInitialAddress] = useState("");

  const payoutCurrencyKey = payoutCurrency.toLowerCase();
  const rate =
    exchangeRates[selectedOfframpAsset.rateKey]?.[payoutCurrencyKey] ??
    exchangeRates[selectedOfframpAsset.rateKey]?.["ugx"] ??
    3720;

  // Fetch admin-configured offramp (cash-out) fee percent once when the modal opens
  useEffect(() => {
    if (!isOpen) return;
    paymentTypeApi
      .getPaymentTypes()
      .then((res) => {
        const mobileFee = res.data?.find((pt) => pt.type === "MOBILE" && pt.fee_type === "PERCENTAGE");
        if (mobileFee) setOfframpFeePercent(mobileFee.fee);
      })
      .catch((err) => console.error("getPaymentTypes failed", err));
  }, [isOpen]);

  // Calculate fiat (UGX/KES/TZS) when crypto amount changes
  useEffect(() => {
    if (offrampAmount && !isNaN(parseFloat(offrampAmount)) && rate > 0) {
      const num = parseFloat(offrampAmount);
      const fee = num * (offrampFeePercent / 100);
      const netAmount = num - fee;
      const value = (netAmount * rate).toFixed(2);
      setFiatAmount(value);
    } else {
      setFiatAmount("");
    }
  }, [offrampAmount, rate, offrampFeePercent]);

  // Fetch payment methods when offramp is shown (mobile money only)
  useEffect(() => {
    if (isOpen && sendMode === "offramp") {
      fetchPaymentMethods("MOBILE");
    }
  }, [isOpen, sendMode]);

  // Load favorites when crypto send mode is active
  useEffect(() => {
    if (isOpen && sendMode === "crypto") {
      setFavorites(loadFavorites());
    }
  }, [isOpen, sendMode]);

  const isBaseCrypto = selectedCryptoAsset.chain === "base";
  // For Base: always use the typed address. For XRPL: use favorites or custom.
  // A typed value may be a tag, so prefer the address the directory resolved it
  // to; a plain address resolves to itself, and favorites are already addresses.
  const typedDestination = resolvedRecipient?.address?.trim() || customAddress.trim();
  const cryptoDestinationAddress = isBaseCrypto
    ? typedDestination
    : useCustomAddress
      ? typedDestination
      : favorites.find((f) => f.id === selectedFavoriteId)?.address?.trim() || "";
  const cryptoWalletOk = isBaseCrypto ? evmConnected : isConnected;
  const cryptoAddrMinLen = isBaseCrypto ? 42 : 25;
  const cryptoCanPreview =
    cryptoWalletOk &&
    parseFloat(cryptoAmount) > 0 &&
    cryptoDestinationAddress.length >= cryptoAddrMinLen;

  // Auto-populate recipient from selected payment method
  useEffect(() => {
    if (selectedPaymentMethod && receiverType === "saved") {
      const pm = paymentMethods.find(p => p.id === selectedPaymentMethod);
      if (pm) setRecipient(pm.phone_number || "");
    }
  }, [selectedPaymentMethod, paymentMethods, receiverType]);

  const fetchPaymentMethods = async (paymentType: "MOBILE" | "BANK" = "MOBILE") => {
    try {
      setIsLoadingPaymentMethods(true);
      const response = await paymentMethodApi.getUserPaymentMethods(paymentType);
      if (response.data) {
        setPaymentMethods(response.data);
      }
    } catch (error: any) {
      console.error("Failed to fetch payment methods:", error);
    } finally {
      setIsLoadingPaymentMethods(false);
    }
  };


  useEffect(() => {
    if (selectedPaymentMethod) {
      const pm = paymentMethods.find(p => p.id === selectedPaymentMethod);
      if (pm) {
        setRecipient(pm.phone_number || "");
        setRecipientName(pm.account_name || "");
      }
    } else {
      setRecipient("");
      setRecipientName("");
    }
  }, [selectedPaymentMethod, paymentMethods]);

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};
    if (!offrampAmount || parseFloat(offrampAmount) <= 0) {
      newErrors.offrampAmount = "Please enter a valid amount";
    }
    if (receiverType === "saved" && !selectedPaymentMethod) {
      newErrors.recipient = "Please select a payment method";
    } else if (receiverType === "onetime" && !recipient) {
      newErrors.recipient = "Please enter recipient phone";
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSend = async () => {
    if (!selectedOfframpAsset.supportsFiatOfframp) {
      toast.error("Mobile money offramp is not available for this asset yet.");
      return;
    }

    const isBaseOfframp = selectedChain === "base";

    // Base settles by pulling tokens from the sender's wallet, so it still needs a
    // connected EVM wallet. XRPL can fall back to a manual deposit (address + tag QR).
    if (isBaseOfframp && !evmConnected) {
      toast.error("Connect your Base wallet to send USDC/USDT");
      return;
    }

    if (!validateForm()) {
      toast.error("Please fill in all required fields");
      return;
    }

    if (!showPreview) {
      setShowPreview(true);
      return;
    }

    sendCancelledRef.current = false;
    setIsLoading(true);

    try {
      const accountNumber = receiverType === "saved" && selectedPaymentMethod
        ? paymentMethods.find(pm => pm.id === selectedPaymentMethod)?.phone_number || recipient
        : recipient.replace(/\s/g, "").replace(/\D/g, "");

      const selectedPm = selectedPaymentMethod ? paymentMethods.find(pm => pm.id === selectedPaymentMethod) : undefined;
      const autoNetwork = receiverType === "saved" ? (selectedPm as any)?.network : undefined;

      const payoutPayload = {
        amount: parseFloat(offrampAmount),
        fiat_amount: parseFloat(fiatAmount),
        payment_mode: "MOBILE",
        currency: payoutCurrency,
        account_number: accountNumber,
        network: autoNetwork || undefined,
        payment_method_id: selectedPaymentMethod || undefined,
        narration: `${selectedOfframpAsset.code} offramp`,
        chain: isBaseOfframp ? ("base" as const) : ("xrpl" as const),
        sender_address: isBaseOfframp ? evmAddress! : undefined,
        asset: selectedOfframpAsset.code,
      };
      const response = await walletApi.createPayoutRequest(payoutPayload);

      if (isBaseOfframp) {
        const data = response.data as { base_custody_address?: string; amount: number; trans_id?: string };
        if (!data?.base_custody_address) {
          toast.error(response.message || "Invalid Base payout response");
          return;
        }

        const timeoutPromise = new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error("SEND_TIMEOUT")), SEND_TIMEOUT_MS);
        });
        const tokenAddress =
          selectedOfframpAsset.code === "USDT" ? BASE_USDT_CONTRACT : BASE_USDC_CONTRACT;
        const sendResult = await Promise.race([
          baseService.sendErc20(tokenAddress, data.base_custody_address, String(data.amount), selectedOfframpAsset.decimals),
          timeoutPromise,
        ]);

        if (sendCancelledRef.current) return;

        if (sendResult.error) {
          toast.error(sendResult.error);
          return;
        }
        if (sendResult.hash) {
          if (data.trans_id) {
            try {
              await walletApi.confirmBaseOfframp({ trans_id: data.trans_id, tx_hash: sendResult.hash });
            } catch (confirmErr: unknown) {
              console.warn("[SendModal] confirmBaseOfframp:", confirmErr);
              toast.message(
                "Transfer sent on Base. Mobile payout will complete once the transaction is confirmed."
              );
            }
          }
          toast.success(
            `Sent ${offrampAmount} ${selectedOfframpAsset.code}. Once confirmed on Base, ${fiatAmount} ${payoutCurrency} will be sent to the recipient.`
          );
          resetAndClose();
          if (onSuccess) onSuccess();
        } else {
          toast.error("Unexpected response from wallet. Please try again.");
        }
        return;
      }

      const data = response.data as { xrpl_destination: string; memo: string; amount: number };
      if (!data?.xrpl_destination || !data?.memo) {
        toast.error(response.message || "Invalid payout response");
        return;
      }

      // No connected XRPL wallet → show a deposit address + tag QR so the user can
      // send the crypto manually from their own wallet.
      if (!isConnected) {
        setPayoutQR(response.data as RlusdPayoutResponse);
        return;
      }

      const issuer = xrplService.getRLUSDIssuer("Mainnet");
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("SEND_TIMEOUT")), SEND_TIMEOUT_MS);
      });
      const sendResult = await Promise.race([
        xrplService.sendPayment(
          data.xrpl_destination,
          String(data.amount),
          selectedOfframpAsset.code,
          issuer,
          data.memo
        ),
        timeoutPromise,
      ]) as { type?: string; result?: { hash?: string } } | undefined;

      if (sendCancelledRef.current) return;

      if (sendResult?.type === "reject") {
        toast.error("Transaction cancelled in GemWallet.");
        return;
      }
      if (sendResult?.type === "response" && sendResult?.result?.hash) {
        toast.success(
          `Sent ${offrampAmount} ${selectedOfframpAsset.code}. Once confirmed on XRPL, ${fiatAmount} ${payoutCurrency} will be sent to the recipient.`
        );
        resetAndClose();
        if (onSuccess) onSuccess();
      } else {
        toast.error("Unexpected response from wallet. Please try again.");
      }
    } catch (error: any) {
      if (sendCancelledRef.current) return;
      console.error("Send error:", error);
      if (error?.message === "SEND_TIMEOUT") {
        toast.error("Request timed out. If your wallet showed an error, try again. If you approved, check your transaction history.");
      } else {
        toast.error(error?.message || "Failed to complete transaction. Please try again.");
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleCancelSend = () => {
    sendCancelledRef.current = true;
    setIsLoading(false);
    toast.info("Cancelled. If you already approved in your wallet, the transaction may still go through.");
  };

  const resetAndClose = () => {
    setSendMode("");
    setOfframpAmount("");
    setFiatAmount("");
    setRecipient("");
    setRecipientName("");
    setSelectedPaymentMethod("");
    setReceiverType("saved");
    setErrors({});
    setShowPreview(false);
    setPayoutQR(null);
    setShowTagQR(false);
    setCryptoAssetId(defaultCryptoAsset.id);
    setCryptoAmount("");
    setSelectedFavoriteId("");
    setCustomAddress("");
    setUseCustomAddress(false);
    setResolvedRecipient(null);
    setCryptoShowPreview(false);
    setSaveAddressModalOpen(false);
    setSaveAddressInitialAddress("");
    onClose();
  };

  const handleCryptoSend = async () => {
    if (!cryptoCanPreview) {
      toast.error("Enter amount and choose a destination address");
      return;
    }
    if (!cryptoShowPreview) {
      setCryptoShowPreview(true);
      return;
    }
    setIsLoading(true);
    try {
      if (isBaseCrypto) {
        if (!evmConnected) {
          toast.error("Connect your Base wallet first");
          return;
        }
        const tokenAddress =
          selectedCryptoAsset.code === "USDT" ? BASE_USDT_CONTRACT : BASE_USDC_CONTRACT;
        const result = await baseService.sendErc20(
          tokenAddress,
          cryptoDestinationAddress,
          cryptoAmount,
          selectedCryptoAsset.decimals
        );
        if (result.error) {
          toast.error(result.error);
          return;
        }
        if (result.hash) {
          toast.success(
            `Sent ${cryptoAmount} ${selectedCryptoAsset.code}. Tx: ${result.hash.slice(0, 8)}...`
          );
          resetAndClose();
          onSuccess?.();
        } else {
          toast.error("Unexpected response from wallet");
        }
      } else {
        if (!isConnected) {
          toast.error("Connect your XRPL wallet first");
          try { await connectWallet(); } catch {}
          return;
        }
        const issuer =
          selectedCryptoAsset.code === "RLUSD"
            ? xrplService.getRLUSDIssuer("Mainnet")
            : undefined;
        const result = (await xrplService.sendPayment(
          cryptoDestinationAddress,
          cryptoAmount,
          selectedCryptoAsset.code,
          issuer
        )) as { type?: string; result?: { hash?: string } };
        if (result?.type === "reject") {
          toast.error("Transaction cancelled in wallet");
          return;
        }
        if (result?.type === "response" && result?.result?.hash) {
          toast.success(
            `Sent ${cryptoAmount} ${selectedCryptoAsset.code}. Tx: ${result.result.hash.slice(0, 8)}...`
          );
          resetAndClose();
          onSuccess?.();
        } else {
          toast.error("Unexpected response from wallet");
        }
      }
    } catch (e: any) {
      toast.error(e?.message || "Failed to send");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveAddress = (newFav: XrplFavorite) => {
    const next = [...favorites, newFav];
    setFavorites(next);
    saveFavorites(next);
    setSelectedFavoriteId(newFav.id);
    setUseCustomAddress(false);
  };

  const removeFavorite = (id: string) => {
    const next = favorites.filter((f) => f.id !== id);
    setFavorites(next);
    saveFavorites(next);
    if (selectedFavoriteId === id) setSelectedFavoriteId("");
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex justify-end">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={resetAndClose}
          className="absolute inset-0 bg-foreground/40 backdrop-blur-sm"
        />

        <motion.div
          initial={{ x: "100%" }}
          animate={{ x: 0 }}
          exit={{ x: "100%" }}
          transition={{ type: "spring", damping: 25, stiffness: 200 }}
          className="relative bg-card h-full w-full max-w-md shadow-2xl border-l border-border flex flex-col"
        >
          {/* Header */}
          <div className="flex items-center justify-between p-6 border-b border-border">
            <div className="flex items-center gap-3">
              {sendMode !== "" && (
                <button
                  onClick={() => {
                    if (sendMode === "crypto") {
                      setSendMode("");
                      setCryptoAmount("");
                      setSelectedFavoriteId("");
                      setCustomAddress("");
                      setUseCustomAddress(false);
                      setCryptoShowPreview(false);
                    } else {
                      setSendMode("");
                      setShowPreview(false);
                    }
                  }}
                  className="p-2 text-muted-foreground hover:text-foreground transition-colors rounded-lg hover:bg-muted"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              <h2 className="text-xl font-bold text-foreground">Send</h2>
            </div>
            <button
              onClick={resetAndClose}
              className="p-2 text-muted-foreground hover:text-foreground transition-colors rounded-lg hover:bg-muted"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto">
            {/* Send mode choice: offramp vs crypto */}
            {sendMode === "" && (
              <div className="p-6 space-y-5">
                <Label className="text-sm font-medium mb-3 block">How do you want to send?</Label>
                <div className="grid grid-cols-1 gap-3">
                  <button
                    type="button"
                    onClick={() => setSendMode("offramp")}
                    className="p-4 rounded-xl border border-border hover:border-primary hover:bg-primary/5 transition-all text-left flex items-start gap-3"
                  >
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                      <Smartphone className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <p className="font-semibold text-foreground">To mobile money</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Send crypto, recipient gets fiat (UGX, KES, TZS) — where supported
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendMode("crypto")}
                    className="p-4 rounded-xl border border-border hover:border-primary hover:bg-primary/5 transition-all text-left flex items-start gap-3"
                  >
                    <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
                      <Wallet className="w-5 h-5 text-primary" />
                    </div>
                    <div>
                      <p className="font-semibold text-foreground">To wallet address</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Send USDC / USDT (Base) or RLUSD / XRP (XRPL) directly to a wallet address
                      </p>
                    </div>
                  </button>
                  <div
                    className="p-4 rounded-xl border border-border bg-muted/30 text-left flex items-start gap-3 cursor-not-allowed opacity-90"
                    aria-disabled="true"
                  >
                    <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center shrink-0">
                      <Landmark className="w-5 h-5 text-muted-foreground" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-foreground flex items-center gap-2">
                        To bank
                        <Badge variant="secondary" className="text-xs font-normal">Coming soon</Badge>
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">Send crypto to a bank account</p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Crypto send (USDC/USDT on Base or RLUSD/XRP on XRPL) */}
            {sendMode === "crypto" && (
              <div className="p-6 space-y-5">
                {/* Wallet not connected for the selected asset's chain */}
                {!cryptoWalletOk && cryptoSendAssets.length === 0 && (
                  <div className="p-4 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-lg flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-yellow-600 shrink-0 mt-0.5" />
                    <p className="text-sm font-medium text-yellow-800 dark:text-yellow-200">
                      Connect a wallet first to send crypto
                    </p>
                  </div>
                )}
                {!cryptoWalletOk && cryptoSendAssets.length > 0 && (
                  <div className="p-4 bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-lg flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-yellow-600 shrink-0 mt-0.5" />
                    <p className="text-sm font-medium text-yellow-800 dark:text-yellow-200">
                      Connect your {isBaseCrypto ? "Base" : "XRPL"} wallet to send{" "}
                      {selectedCryptoAsset.code}
                    </p>
                  </div>
                )}

                <AssetAmountItem
                  assetId={cryptoAssetId}
                  onAssetChange={setCryptoAssetId}
                  amount={cryptoAmount}
                  onAmountChange={setCryptoAmount}
                  assets={cryptoSendAssets.length > 0 ? cryptoSendAssets : undefined}
                />

                {/* XRPL: favorites + custom address toggle */}
                {!isBaseCrypto && (
                  <>
                    <div>
                      <Label className="text-sm font-medium mb-2">Send to</Label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setUseCustomAddress(false)}
                          className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium transition-all ${!useCustomAddress ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
                        >
                          Favorites
                        </button>
                        <button
                          type="button"
                          onClick={() => setUseCustomAddress(true)}
                          className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium transition-all ${useCustomAddress ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
                        >
                          New address
                        </button>
                      </div>
                    </div>
                    {!useCustomAddress ? (
                      <div>
                        <Label className="text-sm font-medium">Select favorite</Label>
                        <Select value={selectedFavoriteId || undefined} onValueChange={setSelectedFavoriteId}>
                          <SelectTrigger className="mt-1.5 h-12 bg-background">
                            <SelectValue placeholder="Select saved address" />
                          </SelectTrigger>
                          <SelectContent className="bg-popover border-border">
                            {favorites.length === 0 ? (
                              <div className="p-4 text-center text-sm text-muted-foreground">No saved addresses</div>
                            ) : (
                              favorites.map((f) => (
                                <SelectItem key={f.id} value={f.id}>
                                  <div className="flex flex-col">
                                    <span className="font-medium truncate">{f.label}</span>
                                    <span className="text-xs text-muted-foreground font-mono truncate">{f.address}</span>
                                  </div>
                                </SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                        <button
                          type="button"
                          className="text-sm text-primary hover:underline mt-2 block"
                          onClick={() => {
                            setSaveAddressInitialAddress("");
                            setSaveAddressModalOpen(true);
                          }}
                        >
                          Add new address
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <RecipientInput
                          value={customAddress}
                          onChange={setCustomAddress}
                          onResolved={setResolvedRecipient}
                          chain="xrpl"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className="w-full h-11 gap-2"
                          onClick={() => {
                            setSaveAddressInitialAddress(customAddress.trim());
                            setSaveAddressModalOpen(true);
                          }}
                          disabled={customAddress.trim().length < 25}
                        >
                          <Plus className="w-4 h-4" /> Save to favorites
                        </Button>
                      </div>
                    )}
                  </>
                )}

                {/* Base: address or tag */}
                {isBaseCrypto && (
                  <RecipientInput
                    value={customAddress}
                    onChange={setCustomAddress}
                    onResolved={setResolvedRecipient}
                    chain="base"
                    label="Send to (Base address or tag)"
                  />
                )}

                {cryptoShowPreview && (
                  <div className="rounded-lg border border-border p-4 space-y-3 bg-muted/30">
                    <h3 className="text-base font-semibold text-foreground">Review</h3>
                    <div className="space-y-2.5">
                      <div className="flex justify-between items-center gap-2">
                        <span className="text-sm text-muted-foreground">Amount</span>
                        <span className="font-semibold tabular-nums">
                          {Number(cryptoAmount).toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 6,
                          })}{" "}
                          {selectedCryptoAsset.code}
                        </span>
                      </div>
                      <div className="flex justify-between items-center gap-2">
                        <span className="text-sm text-muted-foreground">Network</span>
                        <span className="text-sm font-medium">
                          {isBaseCrypto ? "Base" : "XRPL"}
                        </span>
                      </div>
                      {/* Confirm the human, not just the base58, before signing. */}
                      {(resolvedRecipient?.tag || resolvedRecipient?.saved_as) && (
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-sm text-muted-foreground shrink-0">Recipient</span>
                          <span className="text-sm font-medium text-right truncate max-w-[220px]">
                            {resolvedRecipient.tag ? `@${resolvedRecipient.tag}` : resolvedRecipient.saved_as}
                            {resolvedRecipient.display_name ? ` · ${resolvedRecipient.display_name}` : ""}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between items-center gap-2">
                        <span className="text-sm text-muted-foreground shrink-0">To</span>
                        <span className="font-mono text-sm truncate max-w-[220px] text-right" title={cryptoDestinationAddress}>
                          {cryptoDestinationAddress}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Offramp: mobile money only */}
            {sendMode === "offramp" && (
              <>
            {!payoutQR && walletConnectedForOfframp && selectedOfframpAsset.supportsFiatOfframp && (
              <div className="p-2.5 mx-4 mt-4 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg flex items-center gap-2">
                <Wallet className="w-4 h-4 text-green-600 dark:text-green-400 shrink-0" />
                <p className="text-xs font-medium text-green-800 dark:text-green-200">
                  Wallet connected · {walletAddress?.slice(0, 6)}...{walletAddress?.slice(-4)}
                </p>
              </div>
            )}

            {!payoutQR && !walletConnectedForOfframp && selectedChain !== "base" && selectedOfframpAsset.supportsFiatOfframp && (
              <div className="p-2.5 mx-4 mt-4 bg-primary/5 border border-primary/20 rounded-lg flex items-start gap-2">
                <Wallet className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <p className="text-xs text-muted-foreground">
                  No wallet connected — we'll show a deposit address + tag after you review.
                </p>
              </div>
            )}

            {/* XRPL deposit address + tag (no connected wallet) — compact */}
            {payoutQR && (
              <div className="p-4 space-y-3">
                <p className="text-xs text-muted-foreground leading-snug">
                  Send <strong className="text-foreground">{Number(payoutQR.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 })} {selectedOfframpAsset.code}</strong> on the{" "}
                  <strong className="text-foreground">XRP Ledger</strong> to the address below — the
                  destination tag is required.
                </p>

                {/* Deposit address: QR + value together */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">Deposit address (XRPL)</Label>
                  <div className="flex flex-col items-center gap-2 rounded-lg border border-border bg-white p-3">
                    <QRCodeSVG value={payoutQR.xrpl_destination!} size={132} level="M" />
                    <div className="flex items-center gap-1 w-full">
                      <code className="text-[11px] font-mono break-all flex-1 select-all text-black">
                        {payoutQR.xrpl_destination}
                      </code>
                      <CopyButton value={payoutQR.xrpl_destination!} label="Address" />
                    </div>
                  </div>
                </div>

                {/* Destination tag: value + QR toggle (closed by default) */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">Destination tag (required)</Label>
                  <div className="flex items-center gap-1 rounded-lg bg-muted p-2.5">
                    <code className="text-base font-mono font-bold tracking-widest flex-1 select-all">
                      {payoutQR.memo}
                    </code>
                    <button
                      type="button"
                      onClick={() => setShowTagQR((v) => !v)}
                      className={`p-2 rounded-lg transition-colors ${showTagQR ? "bg-background text-foreground" : "text-muted-foreground hover:bg-background hover:text-foreground"}`}
                      title={showTagQR ? "Hide QR" : "Show QR"}
                    >
                      <QrCode className="w-4 h-4" />
                    </button>
                    <CopyButton value={payoutQR.memo!} label="Tag" />
                  </div>
                  {showTagQR && (
                    <div className="flex justify-center rounded-lg border border-border bg-white p-3">
                      <QRCodeSVG value={payoutQR.memo!} size={104} level="M" />
                    </div>
                  )}
                </div>

                {/* Compact summary */}
                <div className="rounded-lg border border-border p-3 space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Recipient gets</span>
                    <span className="font-semibold flex items-center gap-1.5">
                      {payoutCurrencyInfo?.logo && (
                        <img src={payoutCurrencyInfo.logo} alt={payoutCurrency} className="w-5 h-4 object-contain rounded" />
                      )}
                      {fiatAmount} {payoutCurrency}
                    </span>
                  </div>
                  {recipient && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">To</span>
                      <span className="font-medium">{recipient}</span>
                    </div>
                  )}
                  {payoutQR.expires_in_seconds ? (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" /> Valid for
                      </span>
                      <span className="font-medium">{Math.round(payoutQR.expires_in_seconds / 60)} min</span>
                    </div>
                  ) : null}
                </div>
              </div>
            )}

            {!payoutQR && (
            <div className="p-4 space-y-4">
            {/* Offramp form: mobile money only */}
            {sendMode === "offramp" && !showPreview && (
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-medium mb-2">Send from</p>
                  <ChainAssetPicker direction="offramp" />
                </div>

                <div>
                  <Label className="text-sm font-medium">Send to (currency)</Label>
                  <div className="mt-1.5 h-11 rounded-lg border border-input bg-background flex items-center px-1">
                    <CurrencyCombobox
                      value={payoutCurrencyId}
                      onChange={setPayoutCurrencyId}
                      options={SEND_RECEIVE_CURRENCIES.map((id) => getCurrencyById(id))
                        .filter((c): c is Currency => !!c)
                        .map((c) => ({ id: c.id, symbol: c.symbol, logo: c.logo, name: c.name }))}
                      triggerClassName="w-full justify-between"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-sm font-medium">Amount ({selectedOfframpAsset.code})</Label>
                  <div className="flex h-12 rounded-lg border border-input bg-background overflow-hidden focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2">
                    <Input
                      type="number"
                      value={offrampAmount}
                      onChange={(e) => {
                        setOfframpAmount(e.target.value);
                        if (errors.offrampAmount) setErrors({ ...errors, offrampAmount: "" });
                      }}
                      placeholder="0.00"
                      className="h-full border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0 rounded-none"
                    />
                    <div className="flex items-center border-l border-input bg-muted/50 px-3">
                      <span className="text-sm font-medium text-muted-foreground">{selectedOfframpAsset.code}</span>
                    </div>
                  </div>
                  {errors.offrampAmount && (
                    <p className="text-sm text-destructive flex items-center gap-1">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      {errors.offrampAmount}
                    </p>
                  )}
                </div>

                {/* UGX Amount Display */}
                {fiatAmount && (
                  <div className="bg-primary/5 border border-primary/20 rounded-lg p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs text-muted-foreground mb-1">Recipient gets</p>
                        <p className="text-2xl font-bold text-foreground flex items-center gap-2">
                          {payoutCurrencyInfo?.logo && (
                            <img src={payoutCurrencyInfo.logo} alt={payoutCurrency} className="w-6 h-5 object-contain rounded" />
                          )}
                          {fiatAmount} {payoutCurrency}
                        </p>
                      </div>
                      <ArrowRight className="w-6 h-6 text-primary" />
                    </div>
                    <div className="mt-3 pt-3 border-t border-primary/20 space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">You send:</span>
                        <span>
                          {offrampAmount} {selectedOfframpAsset.code}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">Fee ({offrampFeePercent}%):</span>
                        <span>
                          {(parseFloat(offrampAmount) * (offrampFeePercent / 100)).toFixed(6)} {selectedOfframpAsset.code}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">Rate:</span>
                        <span className="flex items-center gap-1">
                          1 {selectedOfframpAsset.code} = {rate.toFixed(2)}
                          {payoutCurrencyInfo?.logo && <img src={payoutCurrencyInfo.logo} alt="" className="w-4 h-3 object-contain rounded inline" />}
                          {payoutCurrency}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Network Selection */}
                {/* Mobile network is auto-detected */}

                <div>
                  <Label className="text-sm font-medium mb-2">Payment From</Label>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { setReceiverType("saved"); setSelectedPaymentMethod(""); }}
                      className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium transition-all ${receiverType === "saved" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
                    >
                      Saved Account
                    </button>
                    <button
                      onClick={() => { setReceiverType("onetime"); setSelectedPaymentMethod(""); }}
                      className={`flex-1 py-2 px-3 rounded-lg text-sm font-medium transition-all ${receiverType === "onetime" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80"}`}
                    >
                      New Number
                    </button>
                  </div>
                </div>
                {receiverType === "saved" && (
                  <div>
                    <Label className="text-sm font-medium">Select Payment Method</Label>
                    <Select value={selectedPaymentMethod || undefined} onValueChange={(v) => { setSelectedPaymentMethod(v); if (errors.recipient) setErrors({ ...errors, recipient: "" }); }}>
                      <SelectTrigger className="mt-1.5 h-12 bg-background">
                        <SelectValue placeholder="Select payment method" />
                      </SelectTrigger>
                      <SelectContent className="bg-popover border-border">
                        {isLoadingPaymentMethods ? <div className="p-4 text-center text-sm text-muted-foreground">Loading...</div> : paymentMethods.length === 0 ? <div className="p-4 text-center text-sm text-muted-foreground">No saved payment methods</div> :                           paymentMethods.map((pm) => (
                          <SelectItem key={pm.id} value={pm.id}>
                            <div className="flex flex-col">
                              <span className="font-medium">{pm.account_name}</span>
                              <span className="text-xs text-muted-foreground">{pm.phone_number}</span>
                              {pm.bank_address && (
                                <span className="text-xs text-muted-foreground truncate max-w-[200px]" title={pm.bank_address}>
                                  {pm.bank_address}
                                </span>
                              )}
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {errors.recipient && <p className="text-sm text-destructive flex items-center gap-1 mt-1"><AlertCircle className="w-4 h-4" />{errors.recipient}</p>}
                  </div>
                )}
                <button type="button" className="text-sm text-primary hover:underline" onClick={() => setAddPaymentMethodOpen(true)}>
                  Add new payment method
                </button>
                {receiverType === "onetime" && (
                  <div>
                    <Label className="text-sm font-medium">Phone Number</Label>
                    <PhoneInput value={recipient} onChange={(value) => { setRecipient(value || ""); if (errors.recipient) setErrors({ ...errors, recipient: "" }); }} defaultCountry="UG" className="mt-1.5" />
                    {errors.recipient && <p className="text-sm text-destructive flex items-center gap-1 mt-1"><AlertCircle className="w-4 h-4" />{errors.recipient}</p>}
                  </div>
                )}
              </div>
            )}

            {/* Preview */}
            {showPreview && (
              <div className="space-y-5">
                <h3 className="text-lg font-semibold">Review Transaction</h3>
                <div className="space-y-4">
                  <div className="flex justify-between items-center py-2">
                    <span className="text-sm text-muted-foreground">You Send</span>
                    <span className="font-semibold text-lg">
                      {offrampAmount} {selectedOfframpAsset.code}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-2">
                    <span className="text-sm text-muted-foreground">They Receive</span>
                    <span className="font-semibold text-lg text-primary flex items-center gap-2">
                      {payoutCurrencyInfo?.logo && (
                        <img src={payoutCurrencyInfo.logo} alt={payoutCurrency} className="w-5 h-4 object-contain rounded" />
                      )}
                      {fiatAmount} {payoutCurrency}
                    </span>
                  </div>
                  <div className="border-t border-border pt-3">
                    <div className="flex justify-between items-center py-1.5">
                      <span className="text-sm text-muted-foreground">Fee ({offrampFeePercent}%)</span>
                      <span className="text-sm font-medium">
                        {(parseFloat(offrampAmount) * (offrampFeePercent / 100)).toFixed(6)} {selectedOfframpAsset.code}
                      </span>
                    </div>
                  </div>
                  <div className="border-t border-border pt-3 space-y-2">
                    <div className="flex justify-between items-center">
                      <span className="text-sm text-muted-foreground">Method</span>
                      <span className="text-sm font-medium">Mobile Money</span>
                    </div>
                    {recipient && (
                      <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">Recipient</span>
                        <span className="text-sm font-medium">{recipient}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            </div>
            )}
            </>
            )}

          </div>

          {/* Footer */}
          <div className="p-6 border-t border-border">
            {sendMode === "crypto" && isConnected && (
              <>
                {!cryptoCanPreview && !cryptoShowPreview && (
                  <p className="text-xs text-muted-foreground px-6 pb-2 text-center">
                    Enter amount and select or add a destination address to continue.
                  </p>
                )}
                <Button
                  onClick={handleCryptoSend}
                  disabled={!cryptoCanPreview && !cryptoShowPreview}
                  className="w-full h-12 gap-2 bg-primary hover:bg-primary/90"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      Sending...
                    </>
                  ) : cryptoShowPreview ? (
                    <>
                      <Send className="w-5 h-5" />
                      Confirm & Send
                    </>
                  ) : (
                    <>
                      <ArrowRight className="w-5 h-5" />
                      Next
                    </>
                  )}
                </Button>
                {cryptoShowPreview && !isLoading && (
                  <Button variant="ghost" className="w-full mt-2" onClick={() => setCryptoShowPreview(false)}>
                    Back
                  </Button>
                )}
              </>
            )}
            {sendMode === "offramp" && (
              <>
            {payoutQR ? (
              <Button
                onClick={() => { onSuccess?.(); resetAndClose(); }}
                className="w-full h-12 bg-primary hover:bg-primary/90"
              >
                Done
              </Button>
            ) : !showPreview ? (
              <Button
                onClick={handleSend}
                className="w-full h-12 bg-primary hover:bg-primary/90"
                disabled={
                  isLoading ||
                  !offrampAmount ||
                  !selectedOfframpAsset.supportsFiatOfframp
                }
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin mr-2" />
                    Processing...
                  </>
                ) : (
                  "Preview"
                )}
              </Button>
            ) : (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => setShowPreview(false)}
                  className="flex-1 h-12"
                  disabled={isLoading}
                >
                  Back
                </Button>
                {isLoading ? (
                  <>
                    <Button
                      variant="outline"
                      onClick={handleCancelSend}
                      className="flex-1 h-12 border-destructive text-destructive hover:bg-destructive/10"
                    >
                      Cancel
                    </Button>
                    <Button disabled className="flex-1 h-12 bg-primary/70 cursor-wait">
                      <Loader2 className="w-5 h-5 animate-spin mr-2" />
                      Processing...
                    </Button>
                  </>
                ) : (
                  <Button
                    onClick={handleSend}
                    className="flex-1 h-12 bg-primary hover:bg-primary/90"
                  >
                    {walletConnectedForOfframp ? "Confirm & Send" : "Get deposit address"}
                  </Button>
                )}
              </div>
            )}
            {showPreview && isLoading && walletConnectedForOfframp && (
              <p className="text-xs text-muted-foreground text-center mt-3">
                Check your wallet popup and approve, or click Cancel to stop.
              </p>
            )}
              </>
            )}
          </div>
        </motion.div>
      </div>
      <AddPaymentMethodModal
        open={addPaymentMethodOpen}
        onOpenChange={setAddPaymentMethodOpen}
        onSuccess={() => fetchPaymentMethods("MOBILE")}
      />
      <AddXRPLAddressModal
        open={saveAddressModalOpen}
        onOpenChange={setSaveAddressModalOpen}
        initialAddress={saveAddressInitialAddress}
        onSave={handleSaveAddress}
      />
    </AnimatePresence>
  );
};
