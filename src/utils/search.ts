const siteName = "TMM";
const network = "Theory, Model, Measurement Network";

const titles: Record<string, string> = {
  "/": "TMM | Theory, Model, Measurement Network in Psychological Science",
  "/about/": "About the Theory, Model, Measurement Network | TMM",
  "/people/": "TMM Researcher Directory | Theory, Model, Measurement Network",
  "/community/": "Membership and Research Collaboration | TMM",
  "/community/recognition/": "Academic Service Certificates and Badges | TMM",
  "/activities/": "Research Activities and Open Calls for Organizers | TMM",
  "/events/": "Psychology Events, Webinars and Registration | TMM",
  "/resources/": "Reading Collections in Psychological Science | TMM",
  "/news/": "Network News and Meeting Notes | TMM",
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

export function searchMetadata(url: URL, title: string, description: string, image: string, detail?: Detail) {
  const page = url.href;
  const root = new URL("/", url).href;
  const publisher = { "@type": "Organization", "@id": root + "#network", name: network, url: root };
  const website = { "@type": "WebSite", "@id": root + "#site", name: siteName, url: root };
  const path = url.pathname;
  const [section, child] = path.split("/").slice(1);
  const fullTitle = titles[path] ?? (/\bTMM\b/.test(title) ? title : title + " | TMM");
  const graph: object[] = [];
  if (path === "/") {
    graph.push(
      { ...publisher, alternateName: siteName, description, logo: root + "images/identity/avatar.png" },
      { ...website, alternateName: network, publisher: { "@id": publisher["@id"] }, inLanguage: "en" },
    );
  } else {
    const crumbs = [{ name: siteName, item: root }];
    if (child && sections[section]) crumbs.push({ name: sections[section], item: root + section + "/" });
    crumbs.push({ name: title, item: page });
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: crumbs.map((crumb, i) => ({ "@type": "ListItem", position: i + 1, ...crumb })),
    });
  }
  if (detail?.kind === "article") {
    graph.push({
      "@type": "Article",
      headline: title,
      description,
      image,
      datePublished: detail.date,
      author: detail.author ? { "@type": "Person", name: detail.author } : publisher,
      publisher,
      mainEntityOfPage: page,
      inLanguage: "en",
    });
  } else if (detail?.kind === "event") {
    const online = /^online\b/i.test(detail.location);
    graph.push({
      "@type": "Event",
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
  }
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\\u003c");
  return { fullTitle, siteName, json };
}
