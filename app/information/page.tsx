import type { Metadata } from "next";
import { information } from "@/content/information";

export const metadata: Metadata = { title: "Information" };

// Renders **bold** spans in the content text.
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
        part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
      )}
    </>
  );
}

export default function InformationPage() {
  const { title, subtitle, intro, sections, credits } = information;

  return (
    <article className="container page prose">
      <h1 className="page-title">{title}</h1>
      <p className="prose__subtitle">{subtitle}</p>
      {intro.map((text, i) => (
        <p key={text} className={i === 0 ? "lead" : undefined}><Rich text={text} /></p>
      ))}

      {sections.map((section) => (
        <section key={section.heading}>
          <h2>{section.heading}</h2>
          {section.paragraphs.map((text) => <p key={text}><Rich text={text} /></p>)}
        </section>
      ))}

      <footer className="prose__credits">
        {credits.map((line) => <p key={line}>{line}</p>)}
      </footer>
    </article>
  );
}
