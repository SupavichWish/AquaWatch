import type { Metadata } from "next";
import LiveOcr from "@/components/LiveOcr";

export const metadata: Metadata = { title: "Live OCR" };

export default function LiveOcrPage() {
  return (
    <div className="container page">
      <h1 className="page-title">Live OCR</h1>
      <p className="page-lead">
        The latest photo of the water meter and what the meter reader read from it: the number drums (whole cubic
        metres) and the three dials (100, 10 and 1 litres).
      </p>
      <LiveOcr />
    </div>
  );
}
