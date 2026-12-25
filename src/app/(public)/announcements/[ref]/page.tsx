import type { Metadata } from "next";
import { getAnnouncementsPublicControllerGetOneQueryKey } from "@/lib/api/client";
import { toParagraphs } from "@/lib/content/format";
import { AnnouncementDetailClient } from "@/components/layout/public-pages";
import type { AnnouncementPublicDto } from "@/lib/api/model";
import { readPublic, requestTime, Seeded } from "@/lib/server-seed";
import { openGraphFor } from "@/lib/content/og";

type Props = {
  params: Promise<{ ref: string }>;
};

const FALLBACK_METADATA: Metadata = {
  title: "Announcement not found",
  description: "This announcement doesn't exist, or isn't published.",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { ref } = await params;

  const announcement = await readPublic<AnnouncementPublicDto>(getAnnouncementsPublicControllerGetOneQueryKey(ref), false);
  // A DRAFT/PENDING_REVIEW/REJECTED/ARCHIVED/unknown ref all 404
  // identically at the API — fall back, with no title leak either way.
  // Any other failure keeps the site's title: the browser may still load it.
  if (!announcement) return announcement === null ? FALLBACK_METADATA : {};
  const description = toParagraphs(announcement.content)[0] ?? "Read the full announcement on Wildcat Radio.";
  return {
    title: announcement.title,
    description,
    openGraph: openGraphFor({
      title: `${announcement.title} · Wildcat Radio`,
      description,
    }),
  };
}

export default async function AnnouncementDetailPage({ params }: Props) {
  const now = await requestTime();
  const { ref } = await params;
  return (
    <Seeded
      now={now}
      queries={[
        { queryKey: getAnnouncementsPublicControllerGetOneQueryKey(ref), revalidate: false },
      ]}
    >
      <AnnouncementDetailClient />
    </Seeded>
  );
}
