// SAMPLE CONTENT. Replace the text below with the real project information.
// The Information page renders whatever is in this file, so no layout changes are needed.

export type InfoSection = {
  heading: string;
  paragraphs?: string[];
  list?: string[];
  closing?: string;
};

export const information: { title: string; intro: string; sections: InfoSection[] } = {
  title: "About AquaWatch",
  intro:
    "AquaWatch is a pilot project that monitors water use at the pilot site and points out readings that look unusual, so staff can check for problems before they become costly.",
  sections: [
    {
      heading: "What AquaWatch does",
      paragraphs: [
        "Smart water meters record how much water the site uses every 30 seconds. AquaWatch shows these readings as a simple chart, from the last hour up to the last 30 days, so short spikes and daily patterns such as the morning and evening peaks are easy to see at a glance.",
      ],
    },
    {
      heading: "How unusual readings are found",
      paragraphs: [
        "Each reading is scored by an Isolation Forest, a machine learning model that finds data points which are easy to separate from the rest. It learns what normal use looks like from past readings, so it does not need examples of real leaks to work.",
        "Readings with a low score are marked as unusual and shown in red on the Monitoring page. The model runs separately from this website and sends its results here.",
      ],
    },
    {
      heading: "What an unusual reading can mean",
      list: [
        "Steady flow late at night, which often points to a leak or a tap left running.",
        "A sudden spike well above the usual peak, such as a burst pipe or a large cleaning job.",
        "Almost no use during busy hours, which can mean a meter or connection fault.",
      ],
      closing: "An unusual reading is a prompt to check, not a confirmed fault.",
    },
    {
      heading: "Data and privacy",
      paragraphs: [
        "AquaWatch stores only meter readings and the time they were taken. It does not collect any personal information.",
      ],
    },
    {
      heading: "Contact",
      paragraphs: ["For questions about the project, email the AquaWatch team at aquawatch@example.com."],
    },
  ],
};
