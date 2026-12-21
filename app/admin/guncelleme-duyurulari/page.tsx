import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireAdminServer } from "@/lib/admin-server";
import UpdateForm from "./UpdateForm";
import styles from "./updates.module.css";

export const dynamic = "force-dynamic";

export default async function UpdateAnnouncementsPage() {
  await requireAdminServer(["super_admin"]);

  return (
    <section className={styles.page}>
      <Link href="/admin"><ArrowLeft size={16} aria-hidden /> Yönetim merkezi</Link>
      <h1>Güncelleme duyuruları</h1>
      <p>Yalnızca güncelleme duyurularına izin veren ve eski bir sürüm kullanan cihazlara bildirim gönderilir.</p>
      <UpdateForm />
    </section>
  );
}
