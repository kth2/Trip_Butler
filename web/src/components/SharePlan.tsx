import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { pdfName, planPdf, planText, type ShareDoc } from "../lib/share";
import { Sheet } from "./Sheet";
import { ErrorBox, RowButton, Toggle } from "./ui";

/** Send a plan to friends. The PDF is made as soon as this opens, because a
 * phone only shows its share menu right after a tap. */
export function SharePlan({ docFor, onClose }: { docFor: (personal: boolean) => ShareDoc; onClose: () => void }) {
  const [personal, setPersonal] = useState(true);
  const [made, setMade] = useState<{ file: File; personal: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const doc = docFor(personal);
  const key = JSON.stringify(doc);

  useEffect(() => {
    let live = true;
    // Photos of the sights can still be arriving; wait for a quiet moment.
    const timer = setTimeout(async () => {
      try {
        const bytes = await planPdf(doc);
        if (live) {
          setMade({ file: new File([bytes], pdfName(doc.title), { type: "application/pdf" }), personal });
          setError(null);
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never offer a file made before the switch was turned off.
  const file = made?.personal === personal ? made.file : null;
  const canShare = !!file && !!navigator.canShare?.({ files: [file] });
  const size = file ? `${(file.size / 1048576).toFixed(1)} MB` : error ? null : t("Preparing…");

  const share = async () => {
    try {
      await navigator.share({ files: [file!], title: doc.title });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError(t("Sharing did not work. Save the PDF and send it from your files."));
    }
  };
  const save = () => {
    const url = URL.createObjectURL(file!);
    const a = document.createElement("a");
    a.href = url;
    a.download = file!.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(planText(doc));
      setCopied(true);
    } catch {
      setError(t("Could not copy the text."));
    }
  };

  return (
    <Sheet title={t("Share this plan")} onClose={onClose}>
      <Toggle
        checked={personal}
        onChange={(v) => {
          setPersonal(v);
          setCopied(false);
        }}
        hint={t("Turn off to send only the places.")}
      >
        {t("Include my hotel, flight times and notes")}
      </Toggle>
      <div className="mt-3">
        <ErrorBox error={error} />
      </div>
      <div className="-mx-5 mt-2 divide-y divide-slate-100 dark:divide-slate-800">
        {(canShare || !file) && <RowButton icon="share" label={t("Share as PDF")} value={size} onClick={share} disabled={!file} />}
        <RowButton icon="down" label={t("Save the PDF on this phone")} value={canShare ? null : size} onClick={save} disabled={!file} />
        <RowButton icon="message" label={t("Send as a text message")} value={t("Words only, works on any phone")} href={`sms:?body=${encodeURIComponent(planText(doc))}`} />
        <RowButton icon="note" label={copied ? t("Copied") : t("Copy the text")} onClick={copy} />
      </div>
    </Sheet>
  );
}
