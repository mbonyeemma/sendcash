import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2, Copy, Check, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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

const CHAINS = [
  { id: "xrpl", label: "XRPL" },
  { id: "base", label: "Base" },
];

function shortAddress(address: string) {
  return address.length > 20 ? `${address.slice(0, 10)}…${address.slice(-6)}` : address;
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="p-1 rounded hover:bg-muted text-muted-foreground shrink-0"
      title="Copy"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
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
  const [busyId, setBusyId] = useState<string | null>(null);

  const [tagInput, setTagInput] = useState("");
  const [isSavingTag, setIsSavingTag] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [addMode, setAddMode] = useState<"sendicash" | "address">("sendicash");
  const [newTag, setNewTag] = useState("");
  const [newHandle, setNewHandle] = useState("");
  const [newChain, setNewChain] = useState("xrpl");
  const [newAddress, setNewAddress] = useState("");
  const [newDestTag, setNewDestTag] = useState("");
  const [isAdding, setIsAdding] = useState(false);

  const load = useCallback(async () => {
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
    setIsLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const saveTag = async () => {
    const candidate = tagInput.trim().replace(/^@+/, "");
    if (!candidate) return;
    setIsSavingTag(true);
    try {
      await directoryApi.setTag(candidate);
      toast.success(`Your tag is now @${candidate}`);
      await load();
    } catch {
      /* the API client already reported why */
    } finally {
      setIsSavingTag(false);
    }
  };

  const publishAddress = async (chain: string, address: string) => {
    setBusyId(`publish-${chain}`);
    try {
      await directoryApi.setAddress(chain, address);
      await load();
    } catch {
      /* the API client already reported why */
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
      setShowAdd(false);
      setNewTag("");
      setNewHandle("");
      setNewAddress("");
      setNewDestTag("");
      await load();
    } catch {
      /* the API client already reported why */
    } finally {
      setIsAdding(false);
    }
  };

  const removeBeneficiary = async (id: string) => {
    setBusyId(id);
    try {
      await beneficiaryApi.remove(id);
      setBeneficiaries((prev) => prev.filter((b) => b.id !== id));
    } catch {
      /* the API client already reported why */
    } finally {
      setBusyId(null);
    }
  };

  const refreshBeneficiary = async (id: string) => {
    setBusyId(id);
    try {
      await beneficiaryApi.refresh(id);
      await load();
    } catch {
      /* the API client already reported why */
    } finally {
      setBusyId(null);
    }
  };

  const myAddresses = [
    { chain: "xrpl", label: "XRPL", connected: xrplConnected, address: xrplAddress },
    { chain: "base", label: "Base", connected: evmConnected, address: evmAddress },
  ].map((a) => ({
    ...a,
    published: profile?.addresses?.find((p) => p.chain === a.chain)?.address,
  }));

  const tagCandidate = tagInput.trim().replace(/^@+/, "");
  const tagChanged = Boolean(tagCandidate) && tagCandidate !== profile?.tag;

  const loadingRow = (cols: number) => (
    <TableRow>
      <TableCell colSpan={cols} className="text-center text-muted-foreground py-8">
        <Loader2 className="w-4 h-4 animate-spin inline" />
      </TableCell>
    </TableRow>
  );

  const emptyRow = (cols: number, text: string) => (
    <TableRow>
      <TableCell colSpan={cols} className="text-center text-muted-foreground py-8">
        {text}
      </TableCell>
    </TableRow>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Beneficiaries</h1>
        <p className="text-sm text-muted-foreground mt-1">
          People you send to, your payout methods, and your own tag.
        </p>
      </div>

      <Tabs defaultValue="people">
        <TabsList>
          <TabsTrigger value="people">People</TabsTrigger>
          <TabsTrigger value="payouts">Payout methods</TabsTrigger>
          <TabsTrigger value="tag">My tag</TabsTrigger>
        </TabsList>

        {/* People */}
        <TabsContent value="people" className="space-y-4">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setShowAdd((v) => !v)}>
              <Plus className="w-4 h-4 mr-1.5" />
              Add
            </Button>
          </div>

          {showAdd && (
            <div className="border border-border rounded-lg p-4 space-y-3">
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={addMode === "sendicash" ? "default" : "outline"}
                  onClick={() => setAddMode("sendicash")}
                >
                  By tag
                </Button>
                <Button
                  size="sm"
                  variant={addMode === "address" ? "default" : "outline"}
                  onClick={() => setAddMode("address")}
                >
                  By address
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-sm">Save as</Label>
                  <Input
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    className="mt-1.5"
                  />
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
                    <Label className="text-sm">Their tag</Label>
                    <div className="relative mt-1.5">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                        @
                      </span>
                      <Input
                        value={newHandle.replace(/^@+/, "")}
                        onChange={(e) => setNewHandle(e.target.value)}
                        className="pl-7"
                        autoCapitalize="none"
                        spellCheck={false}
                      />
                    </div>
                  </div>
                ) : (
                  <>
                    <div>
                      <Label className="text-sm">Address</Label>
                      <Input
                        value={newAddress}
                        onChange={(e) => setNewAddress(e.target.value)}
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
                          className="mt-1.5"
                        />
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex gap-2">
                <Button onClick={addBeneficiary} disabled={isAdding}>
                  {isAdding ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
                </Button>
                <Button variant="outline" onClick={() => setShowAdd(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          <div className="border border-border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tag</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Network</TableHead>
                  <TableHead>Address</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading
                  ? loadingRow(5)
                  : beneficiaries.length === 0
                    ? emptyRow(5, "No beneficiaries yet.")
                    : beneficiaries.map((b) => (
                        <TableRow key={b.id}>
                          <TableCell className="font-medium">{b.tag}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {b.display_name || "—"}
                          </TableCell>
                          <TableCell className="uppercase text-xs text-muted-foreground">
                            {b.chain}
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <span className="font-mono text-xs">{shortAddress(b.address)}</span>
                              <CopyButton value={b.address} />
                              {b.destination_tag != null && (
                                <span className="text-xs text-muted-foreground">
                                  · tag {b.destination_tag}
                                </span>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            {b.source_tag && (
                              <button
                                type="button"
                                onClick={() => refreshBeneficiary(b.id)}
                                disabled={busyId === b.id}
                                title={`Re-check where @${b.source_tag} delivers`}
                                className="p-1.5 rounded hover:bg-muted text-muted-foreground disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${busyId === b.id ? "animate-spin" : ""}`}
                                />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => removeBeneficiary(b.id)}
                              disabled={busyId === b.id}
                              title="Remove"
                              className="p-1.5 rounded hover:bg-muted text-destructive disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </TableCell>
                        </TableRow>
                      ))}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        {/* Payout methods already on file */}
        <TabsContent value="payouts">
          <div className="border border-border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>Currency</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading
                  ? loadingRow(4)
                  : paymentMethods.length === 0
                    ? emptyRow(4, "No payout methods yet. Add one when you cash out.")
                    : paymentMethods.map((pm) => (
                        <TableRow key={pm.id}>
                          <TableCell className="font-medium">{pm.account_name}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {pm.bank_name || pm.type}
                          </TableCell>
                          <TableCell className="font-mono text-xs">
                            {pm.phone_number || pm.account_number || "—"}
                          </TableCell>
                          <TableCell className="text-muted-foreground">{pm.currency}</TableCell>
                        </TableRow>
                      ))}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        {/* My tag */}
        <TabsContent value="tag" className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[200px]">
              <Label className="text-sm">Your tag</Label>
              <div className="relative mt-1.5">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                  @
                </span>
                <Input
                  value={tagInput.replace(/^@+/, "")}
                  onChange={(e) => setTagInput(e.target.value)}
                  className="pl-7"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>
            </div>
            <Button onClick={saveTag} disabled={!tagChanged || isSavingTag}>
              {isSavingTag ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : profile?.tag ? (
                "Update"
              ) : (
                "Claim"
              )}
            </Button>
            {profile?.tag && <CopyButton value={`@${profile.tag}`} />}
          </div>

          <div className="border border-border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Network</TableHead>
                  <TableHead>Your tag delivers to</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {myAddresses.map((a) => (
                  <TableRow key={a.chain}>
                    <TableCell className="font-medium">{a.label}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {a.published ? (
                        <span className="inline-flex items-center gap-1">
                          {shortAddress(a.published)}
                          <CopyButton value={a.published} />
                        </span>
                      ) : (
                        <span className="text-muted-foreground font-sans">Not set</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {a.connected && a.address && a.address !== a.published ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === `publish-${a.chain}`}
                          onClick={() => publishAddress(a.chain, a.address!)}
                        >
                          {busyId === `publish-${a.chain}` ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            "Use connected wallet"
                          )}
                        </Button>
                      ) : !a.connected && !a.published ? (
                        <span className="text-xs text-muted-foreground">Connect a wallet</span>
                      ) : (
                        <Check className="w-4 h-4 text-green-600 inline" />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="flex items-center justify-between gap-3 border border-border rounded-lg p-4">
            <div>
              <p className="text-sm font-medium text-foreground">Find me by phone number</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Off by default. When on, someone who knows your number can find your tag.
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
                  /* the API client already reported why */
                }
              }}
            >
              {profile?.allow_phone_lookup ? "On" : "Off"}
            </Button>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
};
