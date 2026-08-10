import { useEffect, useState } from "react";
import { Loader2, Check, AlertCircle, AtSign } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { directoryApi, type DirectoryResolution } from "@/services/api";
import { cn } from "@/lib/utils";

interface RecipientInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Fires with the address to actually pay, or null while unresolved. */
  onResolved: (resolved: DirectoryResolution | null) => void;
  chain: string;
  label?: string;
}

/**
 * One field for "who am I paying": a wallet address or a SendiCash tag.
 *
 * It resolves in both directions — a tag shows the address it delivers to, and
 * an address shows whose tag it is (or what you filed it under), so the sender
 * gets a confirmation either way instead of staring at 34 characters of base58.
 */
export const RecipientInput = ({
  value,
  onChange,
  onResolved,
  chain,
  label = "Address or tag",
}: RecipientInputProps) => {
  const [isResolving, setIsResolving] = useState(false);
  const [resolved, setResolved] = useState<DirectoryResolution | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handle = value.trim();
    if (!handle) {
      setResolved(null);
      setError(null);
      onResolved(null);
      return;
    }

    let cancelled = false;
    setIsResolving(true);
    const timer = setTimeout(() => {
      directoryApi
        .resolve(handle, chain)
        .then((res) => {
          if (cancelled) return;
          setResolved(res.data ?? null);
          setError(null);
          onResolved(res.data ?? null);
        })
        .catch((e: unknown) => {
          if (cancelled) return;
          setResolved(null);
          setError((e as { message?: string })?.message || "Could not find that recipient.");
          onResolved(null);
        })
        .finally(() => {
          if (!cancelled) setIsResolving(false);
        });
    }, 450);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      setIsResolving(false);
    };
    // onResolved is a fresh closure each render; depending on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, chain]);

  const looksLikeTag = resolved?.kind === "tag" || resolved?.kind === "phone";

  return (
    <div className="space-y-2">
      <Label className="text-sm font-medium">{label}</Label>
      <div className="relative">
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={chain === "base" ? "0x… or @tag" : "r… or @tag"}
          className="mt-1.5 h-12 font-mono text-sm rounded-lg border border-input pr-10"
          autoCapitalize="none"
          spellCheck={false}
        />
        <span className="absolute right-3 top-1/2 translate-y-[3px] -translate-y-1/2">
          {isResolving ? (
            <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
          ) : resolved ? (
            <Check className="w-4 h-4 text-green-600" />
          ) : null}
        </span>
      </div>

      {/* Entered a tag → show where it lands. */}
      {resolved && looksLikeTag && (
        <div className="rounded-lg border border-green-200 bg-green-50 dark:border-green-900/40 dark:bg-green-900/20 p-3 space-y-1">
          <p className="text-sm font-medium text-green-900 dark:text-green-100 flex items-center gap-1.5">
            <AtSign className="w-3.5 h-3.5" />
            {resolved.tag ?? value.trim()}
            {resolved.display_name && (
              <span className="font-normal text-green-800 dark:text-green-200">
                · {resolved.display_name}
              </span>
            )}
          </p>
          <p className="text-xs font-mono text-green-800 dark:text-green-200 break-all">
            {resolved.address}
          </p>
          {resolved.destination_tag != null && (
            <p className="text-xs text-green-800 dark:text-green-200">
              Destination tag: {resolved.destination_tag}
            </p>
          )}
        </div>
      )}

      {/* Entered an address → show whose it is, if we know. */}
      {resolved && resolved.kind === "address" && (resolved.tag || resolved.saved_as) && (
        <div className="rounded-lg border border-border bg-muted/40 p-3">
          <p className="text-sm text-foreground flex items-center gap-1.5">
            <AtSign className="w-3.5 h-3.5 text-muted-foreground" />
            {resolved.tag ? (
              <>
                <span className="font-medium">{resolved.tag}</span>
                {resolved.display_name && (
                  <span className="text-muted-foreground">· {resolved.display_name}</span>
                )}
              </>
            ) : (
              <span>
                Saved as <span className="font-medium">{resolved.saved_as}</span>
              </span>
            )}
          </p>
        </div>
      )}

      {error && (
        <p className={cn("text-xs flex items-center gap-1", "text-destructive")}>
          <AlertCircle className="w-3.5 h-3.5" />
          {error}
        </p>
      )}
    </div>
  );
};
