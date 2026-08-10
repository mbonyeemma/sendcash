import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Users,
  Plus,
  Trash2,
  Copy,
  Check,
  Loader2,
  RefreshCw,
  AtSign,
  Smartphone,
  Wallet as WalletIcon,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import {
  beneficiaryApi,
  directoryApi,
  paymentMethodApi,
  type Beneficiary,
  type DirectoryProfile,
  type PaymentMethod,
} from "@/services/api";
import { useXRPLWallet } from "@/contexts/XRPLWalletContext";
import { useEVMWallet } from "@/contexts/EVMWalletContext";
import { cn } from "@/lib/utils";

const CHAINS = [
  { id: "xrpl", label: "XRPL" },
  { id: "base", label: "Base" },
];

function shortAddress(address: string) {
  return address.length > 16 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={`Copy ${label}`}
      onClick={() => {
        navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="p-1.5 rounded-md hover:bg-muted transition-colors text-muted-foreground"
    >
      {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
    </button>
  );
}

export const BeneficiariesView = () => {
  const { isConnected: xrplConnected, address: xrplAddress } = useXRPLWallet();
  const { isConnected: evmConnected, address: evmAddress } = useEVMWallet();

  const [profile, setProfile] = useState<DirectoryProfile | null>(null);
  const [beneficiaries, setBeneficiaries] = useState<Beneficiary[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // "Your tag" editor
  const [tagInput, setTagInput] = useState("");
  const [tagStatus, setTagStatus] = useState<{ available?: boolean; reason?: string } | null>(null);
  const [isSavingTag, setIsSavingTag] = useState(false);

  // Add-beneficiary form
  const [showAdd, setShowAdd] = useState(false);
  const [addMode, setAddMode] = useState<"sendicash" | "address">("sendicash");
  const [newTag, setNewTag] = useState("");
  const [newHandle, setNewHandle] = useState("");
  const [newChain, setNewChain] = useState("xrpl");
  const [newAddress, setNewAddress] = useState("");
  const [newDestTag, setNewDestTag] = useState("");
  const [isAdding, setIsAdding] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [profileRes, listRes, pmRes] = await Promise.allSettled([
        directoryApi.getMyProfile(),
        beneficiaryApi.list(),
        paymentMethodApi.getUserPaymentMethods(),
      ]);
      if (profileRes.status === "fulfilled") {
        setProfile(profileRes.value.data ?? null);
        setTagInput(profileRes.value.data?.tag ?? "");
      }
      if (listRes.status === "fulfilled") {
        setBeneficiaries(listRes.value.data?.beneficiaries ?? []);
      }
      if (pmRes.status === "fulfilled") {
        setPaymentMethods(pmRes.value.data ?? []);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Check tag availability as the user types, once they've stopped.
  useEffect(() => {
    const candidate = tagInput.trim().replace(/^@+/, "");
    if (!candidate || candidate === profile?.tag) {
      setTagStatus(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      directoryApi
        .checkTag(candidate)
        .then((res) => {
          if (!cancelled) {
            setTagStatus({ available: res.data?.available, reason: res.data?.reason });
          }
        })
        .catch(() => {
          if (!cancelled) setTagStatus(null);
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tagInput, profile?.tag]);

  const saveTag = async () => {
    const candidate = tagInput.trim().replace(/^@+/, "");
    if (!candidate) return;
    setIsSavingTag(true);
    try {
      await directoryApi.setTag(candidate);
      toast.success(`Your tag is now @${candidate}`);
      await load();
    } catch {
      // The API client already surfaced the reason.
    } finally {
      setIsSavingTag(false);
    }
  };

  /** Point your tag at a connected wallet, so people who send to it reach you. */
  const publishAddress = async (chain: string, address: string) => {
    setBusyId(`publish-${chain}`);
    try {
      await directoryApi.setAddress(chain, address);
      toast.success(`Your tag now delivers ${chain.toUpperCase()} here.`);
      await load();
    } catch {
      /* toast already shown */
    } finally {
      setBusyId(null);
    }
  };

  const addBeneficiary = async () => {
    if (!newTag.trim()) {
      toast.error("Give this beneficiary a tag.");
      return;
    }
    setIsAdding(true);
    try {
      await beneficiaryApi.add(
        addMode === "sendicash"
          ? { tag: newTag.trim(), sendicash_tag: newHandle.trim(), chain: newChain }
          : {
              tag: newTag.trim(),
              chain: newChain,
              address: newAddress.trim(),
              destination_tag: newDestTag ? Number(newDestTag) : null,
            }
      );
      toast.success(`Saved ${newTag.trim()}`);
      setShowAdd(false);
      setNewTag("");
      setNewHandle("");
      setNewAddress("");
      setNewDestTag("");
      await load();
    } catch {
      /* toast already shown */
    } finally {
      setIsAdding(false);
    }
  };

  const removeBeneficiary = async (id: string, tag: string) => {
    setBusyId(id);
    try {
      await beneficiaryApi.remove(id);
      toast.success(`Removed ${tag}`);
      setBeneficiaries((prev) => prev.filter((b) => b.id !== id));
    } catch {
      /* toast already shown */
    } finally {
      setBusyId(null);
    }
  };

  const refreshBeneficiary = async (id: string, tag: string) => {
    setBusyId(id);
    try {
      const res = await beneficiaryApi.refresh(id);
      toast.success(
        res.data?.changed ? `${tag} now points at a new address.` : `${tag} is already up to date.`
      );
      await load();
    } catch {
      /* toast already shown */
    } finally {
      setBusyId(null);
    }
  };

  const myAddresses = useMemo(() => {
    const published = new Map(profile?.addresses?.map((a) => [a.chain, a.address]) ?? []);
    return [
      { chain: "xrpl", label: "XRPL", connected: xrplConnected, address: xrplAddress, published: published.get("xrpl") },
      { chain: "base", label: "Base", connected: evmConnected, address: evmAddress, published: published.get("base") },
    ];
  }, [profile, xrplConnected, xrplAddress, evmConnected, evmAddress]);

  const tagCandidate = tagInput.trim().replace(/^@+/, "");
  const tagChanged = tagCandidate && tagCandidate !== profile?.tag;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Beneficiaries</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Save the people you send to, and share your own tag so they can pay you back.
        </p>
      </div>

      {/* Your SendiCash tag */}
      <section className="bg-card border border-border rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <AtSign className="w-5 h-5 text-primary" />
          <h2 className="font-semibold text-foreground">Your SendiCash tag</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Share this instead of a wallet address. Anyone can send to it, and it keeps working
          if you change wallets.
        </p>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <Label className="text-sm">Tag</Label>
            <div className="relative mt-1.5">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">@</span>
              <Input
                value={tagInput.replace(/^@+/, "")}
                onChange={(e) => setTagInput(e.target.value)}
                placeholder="ema"
                className="pl-7"
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>
            {tagChanged && tagStatus && (
              <p
                className={cn(
                  "text-xs mt-1",
                  tagStatus.available ? "text-green-600 dark:text-green-400" : "text-destructive"
                )}
              >
                {tagStatus.available ? `@${tagCandidate} is available` : tagStatus.reason}
              </p>
            )}
          </div>
          <Button
            onClick={saveTag}
            disabled={!tagChanged || isSavingTag || tagStatus?.available === false}
          >
            {isSavingTag ? <Loader2 className="w-4 h-4 animate-spin" /> : profile?.tag ? "Update" : "Claim"}
          </Button>
          {profile?.tag && (
            <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/40 px-3 py-2">
              <span className="text-sm font-medium text-foreground">@{profile.tag}</span>
              <CopyButton value={`@${profile.tag}`} label="tag" />
            </div>
          )}
        </div>

        {/* Where the tag delivers */}
        <div className="pt-2 space-y-2">
          <p className="text-sm font-medium text-foreground">Where your tag delivers</p>
          {myAddresses.map((a) => (
            <div
              key={a.chain}
              className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{a.label}</p>
                <p className="text-xs font-mono text-muted-foreground truncate">
                  {a.published ? shortAddress(a.published) : "Not set"}
                </p>
              </div>
              {a.connected && a.address && a.address !== a.published ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyId === `publish-${a.chain}`}
                  onClick={() => publishAddress(a.chain, a.address!)}
                >
                  {busyId === `publish-${a.chain}` ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : a.published ? (
                    "Update to connected"
                  ) : (
                    "Use connected wallet"
                  )}
                </Button>
              ) : !a.connected && !a.published ? (
                <span className="text-xs text-muted-foreground">Connect a wallet</span>
              ) : (
                <Check className="w-4 h-4 text-green-600 shrink-0" />
              )}
            </div>
          ))}
          {!profile?.tag && (
            <p className="text-xs text-muted-foreground flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" />
              Claim a tag above before sharing it.
            </p>
          )}
        </div>

        {/* Phone discoverability */}
        <div className="flex items-start justify-between gap-3 pt-2 border-t border-border">
          <div>
            <p className="text-sm font-medium text-foreground">Let people find me by phone number</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Off by default. When on, someone who knows your number can look up your tag.
            </p>
          </div>
          <Button
            size="sm"
            variant={profile?.allow_phone_lookup ? "default" : "outline"}
            onClick={async () => {
              try {
                await directoryApi.setPhoneLookup(!profile?.allow_phone_lookup);
                await load();
              } catch {
                /* toast already shown */
              }
            }}
          >
            {profile?.allow_phone_lookup ? "On" : "Off"}
          </Button>
        </div>
      </section>

      {/* Saved beneficiaries */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-primary" />
            <h2 className="font-semibold text-foreground">Saved beneficiaries</h2>
          </div>
          <Button size="sm" onClick={() => setShowAdd((v) => !v)}>
            <Plus className="w-4 h-4 mr-1.5" />
            Add
          </Button>
        </div>

        {showAdd && (
          <div className="bg-card border border-border rounded-2xl p-6 space-y-4">
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={addMode === "sendicash" ? "default" : "outline"}
                onClick={() => setAddMode("sendicash")}
              >
                By SendiCash tag
              </Button>
              <Button
                size="sm"
                variant={addMode === "address" ? "default" : "outline"}
                onClick={() => setAddMode("address")}
              >
                By address
              </Button>
            </div>

            <div>
              <Label className="text-sm">Save as</Label>
              <Input
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                placeholder="mum, or 0704243765"
                className="mt-1.5"
              />
              <p className="text-xs text-muted-foreground mt-1">
                One word or a phone number — this is just your label for them.
              </p>
            </div>

            <div>
              <Label className="text-sm">Network</Label>
              <Select value={newChain} onValueChange={setNewChain}>
                <SelectTrigger className="mt-1.5">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CHAINS.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {addMode === "sendicash" ? (
              <div>
                <Label className="text-sm">Their SendiCash tag</Label>
                <div className="relative mt-1.5">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">@</span>
                  <Input
                    value={newHandle.replace(/^@+/, "")}
                    onChange={(e) => setNewHandle(e.target.value)}
                    placeholder="ema"
                    className="pl-7"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </div>
              </div>
            ) : (
              <>
                <div>
                  <Label className="text-sm">Wallet address</Label>
                  <Input
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder={newChain === "base" ? "0x…" : "r…"}
                    className="mt-1.5 font-mono text-sm"
                    spellCheck={false}
                  />
                </div>
                {newChain === "xrpl" && (
                  <div>
                    <Label className="text-sm">Destination tag (optional)</Label>
                    <Input
                      value={newDestTag}
                      onChange={(e) => setNewDestTag(e.target.value.replace(/\D/g, ""))}
                      placeholder="Required by most exchanges"
                      className="mt-1.5"
                    />
                  </div>
                )}
              </>
            )}

            <div className="flex gap-2">
              <Button onClick={addBeneficiary} disabled={isAdding} className="flex-1">
                {isAdding ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save beneficiary"}
              </Button>
              <Button variant="outline" onClick={() => setShowAdd(false)}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="flex items-center gap-2 text-muted-foreground py-8 justify-center">
            <Loader2 className="w-5 h-5 animate-spin" />
            Loading…
          </div>
        ) : beneficiaries.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-8 text-center">
            <Users className="w-8 h-8 text-muted-foreground mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">
              No beneficiaries yet. Add someone by their SendiCash tag or wallet address.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {beneficiaries.map((b) => (
              <div key={b.id} className="bg-card border border-border rounded-xl p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-foreground truncate">{b.tag}</p>
                    {b.display_name && (
                      <p className="text-xs text-muted-foreground truncate">{b.display_name}</p>
                    )}
                  </div>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                    {b.chain}
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  <p className="text-xs font-mono text-muted-foreground truncate flex-1">
                    {shortAddress(b.address)}
                  </p>
                  <CopyButton value={b.address} label="address" />
                </div>

                {b.destination_tag != null && (
                  <p className="text-xs text-muted-foreground">Tag: {b.destination_tag}</p>
                )}

                <div className="flex items-center gap-2 pt-1">
                  {b.source_tag && (
                    <button
                      type="button"
                      onClick={() => refreshBeneficiary(b.id, b.tag)}
                      disabled={busyId === b.id}
                      className="text-xs text-primary hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                      title={`Re-check where @${b.source_tag} delivers`}
                    >
                      <RefreshCw className={cn("w-3 h-3", busyId === b.id && "animate-spin")} />
                      @{b.source_tag}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeBeneficiary(b.id, b.tag)}
                    disabled={busyId === b.id}
                    className="ml-auto text-xs text-destructive hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Payment methods already on file */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Smartphone className="w-5 h-5 text-primary" />
          <h2 className="font-semibold text-foreground">Your payout methods</h2>
        </div>
        <p className="text-sm text-muted-foreground -mt-2">
          Mobile money and bank accounts you've already saved, used when cashing out.
        </p>
        {paymentMethods.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-6 text-center">
            <p className="text-sm text-muted-foreground">
              No payout methods yet. You can add one when you cash out.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {paymentMethods.map((pm) => (
              <div
                key={pm.id}
                className="bg-card border border-border rounded-xl p-4 flex items-center gap-3"
              >
                <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center shrink-0">
                  {pm.type?.toUpperCase() === "BANK" ? (
                    <WalletIcon className="w-4 h-4 text-muted-foreground" />
                  ) : (
                    <Smartphone className="w-4 h-4 text-muted-foreground" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">{pm.account_name}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {pm.phone_number || pm.account_number}
                    {pm.bank_name ? ` · ${pm.bank_name}` : ""}
                    {pm.currency ? ` · ${pm.currency}` : ""}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
