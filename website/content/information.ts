// Text for the Information page. Wrap words in **double asterisks** to make them bold.
// The page renders whatever is in this file, so no layout changes are needed.

export type InfoSection = {
  heading: string;
  paragraphs: string[];
};

export const information: {
  title: string;
  subtitle: string;
  intro: string[];
  sections: InfoSection[];
  credits: string[];
} = {
  title: "About AquaWatch",
  subtitle: "Turning Water Data into Action",
  intro: [
    "**AquaWatch** is an AI-powered water monitoring solution designed to detect unusual water consumption, identify potential waste, and encourage more sustainable water management.",
    "Created and independently developed by **Wish (Supavich)**, a Year 11 student at Brighton College Bangkok, AquaWatch began as an idea to tackle water leakage and inefficiency in everyday environments.",
    "As part of the **CMKL AI Innovator Award 2026**, the project evolved from monitoring water usage in buildings to exploring industrial applications through **AquaWatch Factory: Stop-to-Save**, inspired by Vitamilk's sustainability challenges.",
  ],
  sections: [
    {
      heading: "How It Works",
      paragraphs: [
        "AquaWatch follows a simple **Sense, Learn, Alert** approach. It captures water meter readings, analyses consumption patterns using AI to identify unusual behaviour, and presents the information through an interactive dashboard. By highlighting potential abnormalities, AquaWatch aims to help users detect water waste early and make more informed decisions.",
      ],
    },
    {
      heading: "Our Vision",
      paragraphs: [
        "Rather than replacing existing systems, AquaWatch aims to complement them by providing an additional layer of visibility into water consumption. The project has progressed from an initial concept into a working prototype, with a live monitoring dashboard demonstrating its core capabilities.",
        "While further real-world testing is needed, AquaWatch represents a step toward making intelligent water monitoring more accessible, affordable, and practical.",
        "**Our goal is simple: to turn water data into meaningful action, reduce unnecessary waste, and contribute to a more sustainable future.**",
      ],
    },
  ],
  credits: [
    "Independently created and developed by Wish (Supavich)",
    "Brighton College Bangkok | CMKL AI Innovator Award 2026",
  ],
};
