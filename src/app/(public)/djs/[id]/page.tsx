import type { Metadata } from "next";
import { getGetDjPublicQueryKey, getListDjsPublicQueryKey } from "@/lib/api/client";
import { DjProfileClient } from "@/components/layout/public-pages";
import type { DjPublicDto } from "@/lib/api/model";
import { readPublic, requestTime, Seeded } from "@/lib/server-seed";
import { openGraphFor } from "@/lib/content/og";

type Props = {
  params: Promise<{ id: string }>;
};

const FALLBACK_METADATA: Metadata = {
  title: "DJ not found",
  description: "This DJ profile doesn't exist, or isn't active anymore.",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;

  const dj = await readPublic<DjPublicDto>(getGetDjPublicQueryKey(id), false);
  // An inactive/unknown id 404s directly at the API — fall back (PUB-E-04: no name
  // leak, since the fallback never names the DJ).
  // Any other failure keeps the site's title: the browser may still load it.
  if (!dj) return dj === null ? FALLBACK_METADATA : {};
  const description = dj.bio ?? `${dj.displayName}'s DJ profile on Wildcat Radio.`;
  return {
    title: dj.displayName,
    description,
    openGraph: openGraphFor({
      title: `${dj.displayName} · Wildcat Radio`,
      description,
    }),
  };
}

export default async function DjProfilePage({ params }: Props) {
  const now = await requestTime();
  const { id } = await params;
  return (
    <Seeded
      now={now}
      queries={[
        { queryKey: getGetDjPublicQueryKey(id), revalidate: false },
        { queryKey: getListDjsPublicQueryKey(), revalidate: false },
      ]}
    >
      <DjProfileClient />
    </Seeded>
  );
}
