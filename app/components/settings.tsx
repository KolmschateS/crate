"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useJobs } from "@/components/jobs";
import { send, useJson } from "@/lib/client";
import type { Settings } from "@/lib/server/config";
import type { AudioStatus, RekordboxWriteStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

function Field({ id, label, hint, children }: { id?: string; label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-3 border-b py-6 last:border-0 md:grid-cols-[240px_1fr] md:gap-8">
      <div className="space-y-1">
        <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <div className="min-w-0 space-y-2">{children}</div>
    </div>
  );
}

type Secret = { api: string; field: "token" | "cookie"; id: string; label: string; noun: string; hint: string; placeholder: string; maxLength: number };

const DISCOGS: Secret = {
  api: "/api/discogs-token", field: "token", id: "discogs-token", label: "Discogs", noun: "Discogs token",
  hint: "Create a personal token at discogs.com → Settings → Developers.", placeholder: "Personal access token", maxLength: 200,
};
const BANDCAMP: Secret = {
  api: "/api/bandcamp-cookie", field: "cookie", id: "bandcamp-cookie", label: "Bandcamp cookie", noun: "Bandcamp cookie",
  hint: "Needed to download. Log in at bandcamp.com, then copy the identity cookie's value from your browser's developer tools (Application → Cookies).",
  placeholder: "identity cookie value", maxLength: 4000,
};

export const secretStatus = (data: { set?: boolean } | null, error: boolean) =>
  data ? (data.set ? "Connected" : "Not set") : error ? "Couldn't check (error)" : "Checking…";

/** A secret the engine keeps (chmod 600): only its status comes back, never the value. */
function SecretSection({ s }: { s: Secret }) {
  const { data, error, reload } = useJson<{ set?: boolean }>(s.api);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const call = async (method: "PUT" | "DELETE") => {
    setBusy(true);
    const r = await send<{ error?: string }>(s.api, method === "PUT" ? { [s.field]: value.trim() } : {}, method);
    setBusy(false);
    if (r.ok) {
      setValue("");
      toast.success(method === "PUT" ? `${s.noun} saved` : `${s.noun} removed`);
    } else toast.error(`Could not update the ${s.noun}`, { description: r.data.error });
    reload();
  };
  return (
    <form
      className="mt-6 rounded-xl border bg-card px-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) call("PUT");
      }}
    >
      <Field id={s.id} label={s.label} hint={s.hint}>
        <p className="text-sm">
          <span className={cn("mr-2 inline-block size-1.5 rounded-full align-middle", data?.set ? "bg-ok" : "bg-muted-foreground/50")} />
          {secretStatus(data, error)}
          {!data && error && <Button type="button" variant="link" size="sm" className="ml-2 h-auto p-0" onClick={reload}>Retry</Button>}
        </p>
        <div className="flex gap-2">
          <Input
            id={s.id}
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={s.maxLength}
            placeholder={data?.set ? `Paste a new ${s.field} to replace it` : s.placeholder}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" disabled={busy || !value.trim()}>Save</Button>
        </div>
        {data?.set && (
          <Button type="button" variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground" disabled={busy} onClick={() => call("DELETE")}>
            Remove {s.field}
          </Button>
        )}
      </Field>
    </form>
  );
}

function RekordboxSection() {
  const { data, reload } = useJson<RekordboxWriteStatus>("/api/rekordbox/status");
  const [target, setTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    if (!target) return;
    setBusy(true);
    const r = await send<{ error?: string }>("/api/rekordbox/restore", { name: target });
    setBusy(false);
    setTarget(null);
    if (r.ok) toast.success("Backup restored", { description: target });
    else toast.error("Could not restore the backup", { description: r.data.error });
    reload();
  };
  return (
    <div className="mt-6 rounded-xl border bg-card px-5">
      <Field label="Rekordbox backups" hint="Crate backs up master.db before every write. The newest 20 are kept.">
        {data?.running && <p className="text-sm text-muted-foreground">Close Rekordbox first</p>}
        {data && !data.backups.length && <p className="text-sm text-muted-foreground">No backups yet.</p>}
        {!data && <p className="text-sm text-muted-foreground">Checking…</p>}
        <ul className="divide-y">
          {data?.backups.map((b) => (
            <li key={b.name} className="flex items-center justify-between gap-2 py-1.5 text-sm tabular-nums">
              <span>{new Date(b.createdAt).toLocaleString()}</span>
              <Button variant="ghost" size="sm" disabled={data.running || busy} onClick={() => setTarget(b.name)}>Restore</Button>
            </li>
          ))}
        </ul>
      </Field>
      <AlertDialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore this backup?</AlertDialogTitle>
            <AlertDialogDescription>
              Rekordbox goes back to {target && data ? new Date(data.backups.find((b) => b.name === target)?.createdAt ?? "").toLocaleString() : ""}. Crate backs up the current library first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={restore}>Restore</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AudioSection() {
  const { jobs, start, finished } = useJobs();
  const { data } = useJson<AudioStatus>("/api/sound/status", 0, [finished]);
  const ready = !!data?.installed && data.models;
  return (
    <div className="mt-6 rounded-xl border bg-card px-5">
      <Field label="Audio" hint="Sound analysis on this Mac for Lijkt op and tag suggestions.">
        {data ? (
          <>
            <p className="text-sm">
              <span className={cn("mr-2 inline-block size-1.5 rounded-full align-middle", ready ? "bg-ok" : "bg-muted-foreground/50")} />
              {ready ? `Installed · ${data.model}` : "Not installed"}
            </p>
            {!ready && <p className="text-sm text-muted-foreground">Run <code className="font-mono text-[13px]">make audio</code> in the crate-tool folder.</p>}
            <p className="text-sm text-muted-foreground tabular-nums">{data.analysed.toLocaleString("en")} / {data.total.toLocaleString("en")} analysed</p>
            <Button variant="secondary" size="sm" disabled={!ready || jobs.analyze?.status === "running"} onClick={() => start("analyze")}>Analyse</Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Checking…</p>
        )}
      </Field>
    </div>
  );
}

export function SettingsView() {
  const { data, reload } = useJson<Settings & { libraryExists?: boolean }>("/api/settings");
  const [form, setForm] = useState<Pick<Settings, "sources" | "library" | "quarantine"> & { bandcampFan: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Seed the form once the settings arrive.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (data && !form) setForm({ sources: data.sources, library: data.library, quarantine: data.quarantine, bandcampFan: data.bandcampFan ?? "" });
  }, [data, form]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    const body = { ...form, sources: form.sources.map((s) => s.trim()).filter(Boolean), library: form.library.trim(), quarantine: form.quarantine.trim(), bandcampFan: form.bandcampFan.trim() };
    const r = await send<{ error?: string }>("/api/settings", body, "PUT");
    setBusy(false);
    if (r.ok) {
      setForm(body);
      reload();
      toast.success("Settings saved");
    } else toast.error("Could not save settings", { description: r.data.error });
  };

  const setSource = (i: number, v: string) => form && setForm({ ...form, sources: form.sources.map((s, j) => (j === i ? v : s)) });

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:px-10 md:py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-1 text-sm text-muted-foreground">Folders Crate reads from and writes to. Paths are absolute or start with ~.</p>
      {form && (
        <form onSubmit={save} className="mt-6">
          <div className="rounded-xl border bg-card px-5">
            <Field label="Sources" hint="Folders scanned for new downloads, such as Soulseek and Downloads.">
              {form.sources.map((s, i) => (
                <div key={i} className="flex gap-2">
                  <Input aria-label={`Source ${i + 1}`} value={s} placeholder="~/Soulseek" onChange={(e) => setSource(i, e.target.value)} className="font-mono text-[13px]" />
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove source ${i + 1}`} onClick={() => setForm({ ...form, sources: form.sources.filter((_, j) => j !== i) })}>
                    <X />
                  </Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setForm({ ...form, sources: [...form.sources, ""] })}>
                <Plus /> Add source
              </Button>
            </Field>
            <Field id="library" label="DJ folder" hint="Approved tracks land here as AIFF. Rekordbox reads this folder.">
              <Input id="library" value={form.library} onChange={(e) => setForm({ ...form, library: e.target.value })} className="font-mono text-[13px]" />
              {data?.libraryExists === false && (
                <p className="text-sm text-suspect">This folder does not exist yet. Pick your existing DJ folder, or Crate creates it when it adds the first track.</p>
              )}
            </Field>
            <Field id="quarantine" label="Quarantine" hint="Fakes and broken files are moved here unchanged.">
              <Input id="quarantine" value={form.quarantine} onChange={(e) => setForm({ ...form, quarantine: e.target.value })} className="font-mono text-[13px]" />
            </Field>
            <Field id="bandcamp-fan" label="Bandcamp username" hint="The name in your fan page address, bandcamp.com/name. Your collection must be public.">
              <Input id="bandcamp-fan" value={form.bandcampFan} placeholder="name" onChange={(e) => setForm({ ...form, bandcampFan: e.target.value })} className="font-mono text-[13px]" />
            </Field>
          </div>
          <div className="mt-4 flex justify-end">
            <Button type="submit" disabled={busy}>Save settings</Button>
          </div>
        </form>
      )}
      <SecretSection s={DISCOGS} />
      <SecretSection s={BANDCAMP} />
      <RekordboxSection />
      <AudioSection />
    </div>
  );
}
