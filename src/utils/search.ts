import { collections, dvp, illusions } from "../data/collections";
import { contactEmail } from "./contact";

const siteName = "TMM";
const network = "Theory, Model, Measurement Network";
const names = ["TMM Network", "Theory, Model, Measurement (TMM) Network"];

const titles: Record<string, string> = {
  "/": "TMM | Theory, Model, Measurement Network in Psychological Science",
  "/about/": "About the Theory, Model, Measurement Network | TMM",
  "/people/": "TMM Researcher Directory | Theory, Model, Measurement Network",
  "/community/": "Join the TMM Network | Psychology Research Collaboration",
  "/community/recognition/": "Academic Service Certificates and Badges | TMM",
  "/activities/": "Organize Psychology Reading Groups and Challenges | TMM",
  "/events/": "Psychology Webinars, Panels and Registration | TMM Network",
  "/resources/": "Psychological Measurement and Modeling Resources | TMM",
  "/resources/data-versus-phenomena/": "Data vs. Phenomena in Psychological Theory Testing | TMM",
  "/news/": "TMM Network News and Research Meeting Notes",
  "/contact/": "Contact the TMM Network",
};
const sections: Record<string, string> = {
  events: "Events",
  news: "News",
  resources: "Resources",
  community: "Community",
};

export type Detail =
  | { kind: "article"; date: string; author?: string }
  | { kind: "event"; start: string; end?: string; location: string; speakers: string[] };

// Only reference works already linked from the public reading collections.
const readingLinks: Record<string, string[]> = {
  [`/resources/${dvp.slug}/`]: [
    dvp.anchor.url,
    ...dvp.groups.flatMap(({ items }) => items.map(({ doi }) => `https://doi.org/${doi}`)),
  ],
  [`/resources/${illusions.slug}/`]: [illusions.url, illusions.collectionUrl],
};

const pageTypes: Record<string, string> = {
  "/about/": "AboutPage",
  "/contact/": "ContactPage",
  "/events/": "CollectionPage",
  "/news/": "CollectionPage",
  "/resources/": "CollectionPage",
};

export function searchMetadata(url: URL, title: string, description: string, image: string, detail?: Detail) {
  const page = url.href;
  const root = new URL("/", url).href;
  const publisher = { "@id": root + "#network" };
  const website = { "@id": root + "#site" };
  const path = url.pathname;
  const [section, child] = path.split("/").slice(1);
  const fullTitle = titles[path] ?? (/\bTMM\b/.test(title) ? title : title + " | TMM");
  const graph: object[] = [{
    "@type": "Organization",
    ...publisher,
    name: network,
    alternateName: [siteName, ...names],
    url: root,
    logo: root + "images/identity/avatar.png",
    description: path === "/" ? description : undefined,
    email: path === "/" || path === "/contact/" ? contactEmail : undefined,
  }];
  const citations = readingLinks[path];
  const mainEntity = detail || citations || path === "/resources/" ? { "@id": page + "#main" } : undefined;
  const breadcrumb = path === "/" ? undefined : { "@id": page + "#breadcrumbs" };
  graph.push({
    "@type": pageTypes[path] ?? "WebPage",
    "@id": page,
    url: page,
    name: fullTitle,
    description,
    inLanguage: "en",
    image,
    publisher,
    isPartOf: website,
    about: path === "/" || path === "/about/" ? publisher : undefined,
    breadcrumb,
    mainEntity,
  });
  if (path === "/") {
    graph.push({
      "@type": "WebSite",
      ...website,
      name: siteName,
      alternateName: [...names, network],
      url: root,
      publisher,
      inLanguage: "en",
    });
  } else {
    const crumbs = [{ name: siteName, item: root }];
    if (child && sections[section]) crumbs.push({ name: sections[section], item: root + section + "/" });
    crumbs.push({ name: title, item: page });
    graph.push({
      "@type": "BreadcrumbList",
      ...breadcrumb,
      itemListElement: crumbs.map((crumb, i) => ({ "@type": "ListItem", position: i + 1, ...crumb })),
    });
  }
  if (detail?.kind === "article") {
    graph.push({
      "@type": "Article",
      ...mainEntity,
      headline: title,
      description,
      image,
      datePublished: detail.date,
      author: detail.author ? { "@type": "Person", name: detail.author } : publisher,
      publisher,
      mainEntityOfPage: { "@id": page },
      inLanguage: "en",
    });
  } else if (detail?.kind === "event") {
    const online = /^online\b/i.test(detail.location);
    graph.push({
      "@type": "Event",
      ...mainEntity,
      name: title,
      description,
      image,
      url: page,
      organizer: publisher,
      startDate: detail.start,
      endDate: detail.end,
      eventAttendanceMode: online ? "https://schema.org/OnlineEventAttendanceMode" : undefined,
      location: online
        ? { "@type": "VirtualLocation", name: detail.location, url: page }
        : { "@type": "Place", name: detail.location },
      performer: detail.speakers.map((name) => ({ "@type": "Person", name })),
    });
  } else if (path === "/resources/") {
    graph.push({
      "@type": "ItemList",
      ...mainEntity,
      itemListElement: collections.map(({ title, slug }, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: title,
        url: new URL(`/resources/${slug}/`, root).href,
      })),
    });
  } else if (citations) {
    graph.push({
      "@type": "LearningResource",
      ...mainEntity,
      name: title,
      description,
      url: page,
      image,
      inLanguage: "en",
      publisher,
      learningResourceType: "Reading list",
      citation: citations,
    });
  }
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
  return { fullTitle, siteName, json };
}
