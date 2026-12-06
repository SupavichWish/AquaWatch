import Link from "next/link";
import HeroWaterline from "@/components/HeroWaterline";
import { getWaterData } from "@/lib/data";
import { lastHours } from "@/lib/stats";

export const dynamic = "force-dynamic"; // readings come from the in-memory copy in lib/supabase.ts

const STEPS = [
  {
    title: "Meters report water use",
    text: "The building’s water meters send a reading every 30 seconds.",
  },
  {
    title: "Isolation Forest scores each reading",
    text: "A model run outside this site marks readings that don’t fit the usual pattern.",
  },
  {
    title: "You review what stood out",
    text: "Unusual readings show in red on the Monitoring page, next to the usual use for that hour.",
  },
];

export default async function HomePage() {
  const { readings, source } = await getWaterData();

  return (
    <>
      <section className="hero">
        <div className="container">
          <h1 className="hero__title">Know when water use isn’t normal.</h1>
          <p className="hero__lead">
            AquaWatch charts metered water use and marks the readings an Isolation Forest model flags
            as unusual, so leaks, bursts and meter faults stand out early.
          </p>
          <div className="actions">
            <Link href="/monitoring" className="button button--primary">Open monitoring</Link>
            <Link href="/information" className="button">About the project</Link>
          </div>
        </div>
        <HeroWaterline readings={lastHours(readings, 6)} isSample={source.kind === "sample"} />
      </section>

      <section className="container steps" aria-labelledby="steps-title">
        <h2 id="steps-title">How it works</h2>
        <ol className="steps__list">
          {STEPS.map((step) => (
            <li key={step.title}>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
