"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiErrorMessage } from "@/lib/utils";

/**
 * The Google Apps Script the user pastes into script.google.com. It runs in
 * their own Gmail on a timer, sends only the bank's alert emails here, and
 * labels a thread once every email in it was accepted — so an email that
 * fails to send is simply tried again on the next run.
 */
function gmailScript(webhookUrl: string, token: string, connectedAt: number) {
  return `// Hisab-Kitab — sends your bank's alert emails to your ledger for review.
const WEBHOOK_URL = '${webhookUrl}';
const TOKEN = '${token}';

// The addresses your bank / wallet alert emails come from.
const SENDERS = ['alerts@your-bank.com'];

// Only emails that arrive after this moment are sent (the time you
// connected, in Unix seconds) — your older transactions are left alone.
const SINCE = ${connectedAt};

const LABEL = 'HisabKitab';

function syncBankEmails() {
  const label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  const query = 'from:(' + SENDERS.join(' OR ') + ') after:' + SINCE + ' -label:' + LABEL;

  GmailApp.search(query, 0, 30).forEach(function (thread) {
    let allAccepted = true;

    thread.getMessages().forEach(function (message) {
      const response = UrlFetchApp.fetch(WEBHOOK_URL, {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + TOKEN },
        payload: JSON.stringify({
          messageId: message.getId(),
          from: message.getFrom(),
          subject: message.getSubject(),
          body: message.getPlainBody().slice(0, 20000),
          receivedAt: message.getDate().toISOString(),
        }),
        muteHttpExceptions: true,
      });

      const code = response.getResponseCode();
      console.log(code + ' ' + message.getSubject() + ' ' + response.getContentText().slice(0, 200));
      if (code < 200 || code >= 300) allAccepted = false;
    });

    if (allAccepted) thread.addLabel(label);
  });
}
`;
}

export function InboundEmailSetup({ connected }: { connected: boolean }) {
  const router = useRouter();
  // The new token, with the moment it was issued — the script's cut-off.
  const [issued, setIssued] = React.useState<{ token: string; at: number } | null>(null);
  const token = issued?.token ?? null;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  async function call(method: "POST" | "DELETE") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/inbound-token", { method });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(body, "Something went wrong. Try again."));
        return;
      }
      setIssued(method === "POST" ? { token: body.token, at: Math.floor(Date.now() / 1000) } : null);
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function generate() {
    if (connected && !confirm("Create a new token? The script using the current one will stop working until you update it.")) {
      return;
    }
    call("POST");
  }

  function disconnect() {
    if (confirm("Turn off bank email import? The script's token will stop working.")) call("DELETE");
  }

  const script = issued ? gmailScript(`${window.location.origin}/api/inbound/email`, issued.token, issued.at) : "";

  async function copyScript() {
    await navigator.clipboard.writeText(script);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="border border-rule rounded-sm px-4 sm:px-6 py-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm">{connected ? "Connected" : "Not connected"}</p>
          <p className="text-xs text-ink-muted mt-0.5">
            A small script in your Gmail sends your bank&apos;s alert emails here. Each one waits in Review until you
            add a category and approve it — nothing reaches your balances on its own.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {connected && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={disconnect}>
              Disconnect
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={busy} onClick={generate}>
            {connected ? "New token" : "Connect Gmail"}
          </Button>
        </div>
      </div>

      {error && <p className="text-sm text-debit">{error}</p>}

      {token && (
        <div className="space-y-3">
          <p className="text-sm">
            Your script is ready. It contains your token, which is shown only this once — copy it now.
          </p>
          <ol className="text-xs text-ink-muted list-decimal pl-4 space-y-1">
            <li>
              Open <span className="text-ink">script.google.com</span> with the Gmail account your bank emails, and
              create a New project.
            </li>
            <li>Delete what is there, paste this script, and put your bank&apos;s sender address(es) in SENDERS.</li>
            <li>
              Run <span className="text-ink">syncBankEmails</span> once and allow the Gmail permission it asks for.
            </li>
            <li>
              Under Triggers, add a time-driven trigger for <span className="text-ink">syncBankEmails</span> every 10
              minutes.
            </li>
          </ol>
          <div className="relative">
            <textarea
              readOnly
              value={script}
              rows={12}
              className="w-full rounded-sm border border-rule bg-paper p-3 pr-24 font-mono text-xs text-ink"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button variant="outline" size="sm" className="absolute right-2 top-2 bg-paper" onClick={copyScript}>
              {copied ? <Check className="size-3.5" strokeWidth={2} /> : <Copy className="size-3.5" strokeWidth={1.75} />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
