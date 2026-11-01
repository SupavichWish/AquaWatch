import type { Metadata } from "next";
import { information } from "@/content/information";

export const metadata: Metadata = { title: "Information" };

export default function InformationPage() {
  const { title, intro, sections } = information;

  return (
    <article className="container page prose">
      <h1 className="page-title">{title}</h1>
      <p className="lead">{intro}</p>

      {sections.map((section) => (
        <section key={section.heading}>
          <h2>{section.heading}</h2>
          {section.paragraphs?.map((text) => <p key={text}>{text}</p>)}
          {section.list && (
            <ul>
              {section.list.map((item) => <li key={item}>{item}</li>)}
            </ul>
          )}
          {section.closing && <p>{section.closing}</p>}
        </section>
      ))}
    </article>
  );
}
