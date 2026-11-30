import { useEffect, useState } from "react";
import { api } from "./api/endpoints";
import type { RewriteStatus } from "./api/types";
import { ApplicationsPage } from "./pages/ApplicationsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { TailorPage } from "./pages/TailorPage";
import { WordingsPage } from "./pages/WordingsPage";

export const TABS = [
  { id: "profile", label: "Profile" },
  { id: "wordings", label: "Wordings" },
  { id: "tailor", label: "Tailor" },
  { id: "applications", label: "Applications" },
] as const;

export type TabId = (typeof TABS)[number]["id"];

export function tabFromHash(hash: string): TabId {
  const id = hash.replace(/^#/, "");
  return TABS.find((t) => t.id === id)?.id ?? "profile";
}

export function App() {
  const [tab, setTab] = useState<TabId>(() => tabFromHash(window.location.hash));
  const [rewrite, setRewrite] = useState<RewriteStatus>({ available: false, model: null });

  useEffect(() => {
    const onHash = () => setTab(tabFromHash(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    api.rewriteStatus().then(setRewrite, () => setRewrite({ available: false, model: null }));
  }, []);

  return (
    <div className="app">
      <header>
        <h1>tailor</h1>
        <nav aria-label="Sections">
          {TABS.map((t) => (
            <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined}>
              {t.label}
            </a>
          ))}
        </nav>
        <span className="hint ai-status">{rewrite.available ? `AI: ${rewrite.model}` : "AI off"}</span>
      </header>
      <main>
        {tab === "profile" && <ProfilePage />}
        {tab === "wordings" && <WordingsPage aiAvailable={rewrite.available} />}
        {tab === "tailor" && <TailorPage aiAvailable={rewrite.available} />}
        {tab === "applications" && <ApplicationsPage />}
      </main>
    </div>
  );
}
