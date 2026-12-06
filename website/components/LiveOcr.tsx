"use client";

import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { formatDateTime } from "@/lib/format";
import { browserSupabase } from "@/lib/supabaseBrowser";

// The meter reader (meter-ocr/read_meter.py) broadcasts each photo and what it read on this Supabase
// Realtime topic: from a camera or the ESP32 folder with --live, and photos uploaded here with
// `serve`. Nothing is stored or polled: the page shows what arrives, and "Offline" when nothing has
// arrived for OFFLINE_AFTER_MS.
const TOPIC = "meter-ocr";
const OFFLINE_AFTER_MS = 3 * 60_000;
const ANSWER_TIMEOUT_MS = 45_000;
const MAX_UPLOAD_CHARS = 240_000; // Realtime messages are capped at 256 KB (free plan)

type Reading = { liters: number; cubic_meters: number; l100: number; l10: number; l1: number; confidence: number };
type Frame = { image: string; time_stamp: string; reading: Reading | null; note: string | null; id?: string | null };
type Upload = { id: string; image: string; taken: string; failed?: string };

const ago = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
};

/** The photo as a JPEG data URL, made smaller until it fits in one Realtime message. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file); // turned the right way up from the photo's EXIF
  const canvas = document.createElement("canvas");
  let url = "";
  for (const [side, quality] of [[1600, 0.85], [1280, 0.8], [1024, 0.75], [800, 0.7]] as const) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    url = canvas.toDataURL("image/jpeg", quality);
    if (url.length <= MAX_UPLOAD_CHARS) break;
  }
  bitmap.close();
  return url;
}

export default function LiveOcr() {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [readerOn, setReaderOn] = useState<boolean | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const supabase = browserSupabase();
    if (!supabase) return;
    const channel = supabase.channel(TOPIC, { config: { broadcast: { self: false } } });
    channel
      .on("broadcast", { event: "frame" }, ({ payload }) => {
        const f = payload as Frame;
        if (typeof f?.image !== "string" || !f.image.startsWith("data:image/")) return;
        setFrame(f);
        setReceivedAt(Date.now());
        setUpload((u) => (u && f.id === u.id ? null : u)); // our photo came back read
      })
      .on("presence", { event: "sync" }, () => {
        const people = Object.values(channel.presenceState()).flat() as { role?: string }[];
        setReaderOn(people.some((p) => p.role === "reader"));
      })
      .subscribe();
    channelRef.current = channel;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(tick);
      channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, []);

  // No answer in time: keep showing the photo, say why there are no values.
  useEffect(() => {
    if (!upload || upload.failed) return;
    const id = setTimeout(() => setUpload((u) => (u?.id === upload.id
      ? { ...u, failed: "No answer from the meter reader. Is it running (read_meter.py serve)?" } : u)), ANSWER_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [upload]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const id = crypto.randomUUID();
    const taken = new Date(file.lastModified || Date.now()).toISOString();
    try {
      const image = await shrink(file);
      if (!readerOn) {
        setUpload({ id, image, taken, failed: "The meter reader isn't running, so this photo can't be read. Start it with read_meter.py serve." });
        return;
      }
      setUpload({ id, image, taken });
      const res = await channelRef.current?.send({ type: "broadcast", event: "upload", payload: { id, image, taken } });
      if (res !== "ok") setUpload({ id, image, taken, failed: "Couldn't send the photo to the meter reader. Try again." });
    } catch {
      setUpload(null);
      alert("That file couldn't be opened as a photo.");
    } finally {
      if (fileRef.current) fileRef.current.value = ""; // the same file can be chosen again
    }
  };

  const online = frame !== null && now - receivedAt < OFFLINE_AFTER_MS;
  const waiting = upload !== null && !upload.failed;
  const showing = upload ? "upload" : online ? "frame" : "offline";
  const r = showing === "frame" ? frame!.reading : null;
  const na = waiting ? "…" : "N/A";
  const values: { label: string; hint?: string; value: string }[] = [
    { label: "Cubic metres", hint: "number drums, m³", value: r ? String(r.cubic_meters) : na },
    { label: "100 litres", hint: "×0.1 m³ dial", value: r ? String(r.l100) : na },
    { label: "10 litres", hint: "×0.01 m³ dial", value: r ? String(r.l10) : na },
    { label: "1 litre", hint: "×0.001 m³ dial", value: r ? String(r.l1) : na },
    { label: "Confidence of reading", value: r ? `${Math.round(r.confidence * 100)}%` : na },
    {
      label: "Timestamp",
      value: showing === "frame" ? formatDateTime(frame!.time_stamp) : upload ? formatDateTime(upload.taken) : "N/A",
    },
  ];

  return (
    <div className="ocr">
      <figure className="ocr__feed">
        <figcaption className="ocr__status">
          <span className={`ocr__dot ${showing === "frame" ? "ocr__dot--live" : ""}`} aria-hidden="true" />
          {showing === "upload" ? (waiting ? "Reading your photo…" : "Your photo (not read)")
            : showing === "frame" ? <>Live · photo received {ago(now - receivedAt)}</> : "Offline"}
        </figcaption>
        <div className="ocr__frame">
          {showing === "offline"
            ? <p className="ocr__offline">Offline</p>
            : /* eslint-disable-next-line @next/next/no-img-element -- a data URL from the feed or an upload */
              <img
                src={showing === "upload" ? upload!.image : frame!.image}
                alt={showing === "upload" ? "The photo you uploaded" : `Meter photo from ${formatDateTime(frame!.time_stamp)}`}
              />}
        </div>
        <div className="ocr__upload">
          <input
            ref={fileRef}
            id="ocr-file"
            type="file"
            accept="image/*"
            className="ocr__file"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <label htmlFor="ocr-file" className={`btn ${waiting ? "btn--disabled" : ""}`} aria-disabled={waiting}>
            {waiting ? "Reading…" : "Upload a meter photo"}
          </label>
          {upload && !waiting && (
            <button type="button" className="btn btn--secondary" onClick={() => setUpload(null)}>Back to live feed</button>
          )}
          <p className="ocr__hint">
            {readerOn === null ? "Checking for the meter reader…"
              : readerOn ? "The meter reader is running: upload a photo and it reads it in a few seconds."
              : "Uploads are read by the meter reader on the AquaWatch computer; it isn't running right now."}
          </p>
        </div>
      </figure>

      <div className="ocr__values">
        <dl className="ocr__list">
          {values.map((v) => (
            <div key={v.label} className={v.value === "N/A" || v.value === "…" ? "ocr__na" : undefined}>
              <dt>
                {v.label}
                {v.hint && <span>{v.hint}</span>}
              </dt>
              <dd>{v.value}</dd>
            </div>
          ))}
        </dl>
        {r && (
          <p className="note">
            Meter total {(r.liters / 1000).toFixed(3)} m³ ({r.liters.toLocaleString("en-GB")} L).
            {r.confidence < 0.5 && " Low confidence: check the photo before trusting this reading."}
          </p>
        )}
        {showing === "frame" && !r && <p className="note">{frame!.note ?? "No reading from this photo."}</p>}
        {upload?.failed && <p className="note">{upload.failed}</p>}
        {showing === "offline" && (
          <p className="note">
            No photo from the meter reader in the last {OFFLINE_AFTER_MS / 60_000} minutes. Values appear here as soon as
            it sends one, or upload a photo.
          </p>
        )}
      </div>
    </div>
  );
}
