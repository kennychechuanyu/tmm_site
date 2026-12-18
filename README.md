# TMM website

Website of the Theory, Model, Measurement (TMM) Network at [tmmpsych.org](https://tmmpsych.org) and [tmmpsych.vercel.app](https://tmmpsych.vercel.app).

Built with Astro and Tailwind CSS and hosted on Vercel. Pushing to `main` deploys the site.

## Running it locally

Use Node.js 22.23.4 or newer. Local builds default to the static directory. The hosted release uses My TMM for membership and the live directory. See [My TMM](members/README.md) for the local pilot, one-session preview, recovery, tests and administration. Use `npm run members:pilot` to keep test progress between restarts.

```bash
npm install
npm run dev
```

`npm run build` builds the site into `dist/` and then runs Pagefind for the search index, so search only works in a build (`npm run preview`), not in `npm run dev`.

## Where things are

- My TMM uses the live database for profiles, privacy, event registrations and academic service records. Maintain active records through the portal. See the [operations guide](members/OPERATIONS.md) for access, backups and handover.
- The original roster in `src/data/people.ts` supplies the initial import and the static directory for local builds. Original photos go in `public/images/people/` as `lastname-firstname.jpg`, at most 1200 px on the long side.
  The site shows a 400 px WebP copy with the same name from `public/images/people/small/` when there is one.
  Network members who took part in a past event (as speaker, panelist or moderator) or are named under `participants` in a news post get a photo card; the others are listed with their `position`, institution and unit (`role`).
- Events: `src/content/events/`
- Share images (the picture shown when a page link is shared): `public/images/share/`, 1200 × 630 PNG
- News and meeting notes: `src/content/news/`
- Resource collections: `src/data/collections.ts`, plus a page for each in `src/pages/resources/`
- Forms: `src/utils/forms.ts` holds the address all forms are sent to. If it is empty, each form uses its own Formspree address.
- Mailing list (Google Group): `src/utils/newsletter.ts`

Copyright TMM Network. All rights reserved.
