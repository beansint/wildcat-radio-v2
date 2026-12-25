import type { Metadata } from "next";
import { getGetShowPublicQueryKey, getGetShowEpisodesQueryKey } from "@/lib/api/client";
import { ShowDetailClient } from "@/components/layout/public-pages";
import type { ShowPublicDto } from "@/lib/api/model";
import { readPublic, Seeded } from "@/lib/server-seed";
import { openGraphFor } from "@/lib/content/og";

type Props = {
  params: Promise<{ slug: string }>;
};

const FALLBACK_METADATA: Metadata = {
  title: "Show not found",
  description: "This show doesn't exist, or isn't listed anymore.",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;

  const show = await readPublic<ShowPublicDto>(getGetShowPublicQueryKey(slug), false);
  // Unknown/deleted slug 404s at the API (PUB-C-04) — fall back to a
  // generic not-found title/description rather than failing the route.
  // Any other failure keeps the site's title: the browser may still load it.
  if (!show) return show === null ? FALLBACK_METADATA : {};
  const description = show.description ?? `Listen to ${show.name} on Wildcat Radio.`;
  return {
    title: show.name,
    description,
    openGraph: openGraphFor({
      title: `${show.name} · Wildcat Radio`,
      description,
    }),
  };
}

export default async function ShowDetailPage({ params }: Props) {
  const { slug } = await params;
  return (
    // Fresh reads: Next never replaces a stored 200 with a 404, so a cached show
    // would outlive being archived.
    <Seeded
      queries={[
        { queryKey: getGetShowPublicQueryKey(slug), revalidate: false },
        { queryKey: getGetShowEpisodesQueryKey(slug), revalidate: false },
      ]}
    >
      <ShowDetailClient />
    </Seeded>
  );
}
