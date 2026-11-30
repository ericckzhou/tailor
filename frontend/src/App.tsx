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
    <div className={tab === "tailor" ? "app app-fixed" : "app"}>
      <header className="topbar">
        <div className="page topbar-inner">
          <a className="brand" href="#profile" aria-label="tailor home">
            <span className="brand-mark" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M3 4.5h10M3 8h7M3 11.5h4.5" />
              </svg>
            </span>
            <h1 className="brand-name">Tailor</h1>
          </a>
          <nav className="nav" aria-label="Sections">
            {TABS.map((t) => (
              <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined}>
                {t.label}
              </a>
            ))}
          </nav>
          <span className="ai-status" title={rewrite.available ? "AI rewording is available" : "AI rewording is off"}>
            <span className={rewrite.available ? "dot dot-on" : "dot"} aria-hidden="true" />
            {rewrite.available ? `AI: ${rewrite.model}` : "AI off"}
          </span>
        </div>
      </header>
      <main className="page">
        {tab === "profile" && <ProfilePage />}
        {tab === "wordings" && <WordingsPage aiAvailable={rewrite.available} />}
        {/* Kept mounted so a posting and its results survive switching tabs. */}
        <div className="tab-fill" hidden={tab !== "tailor"}>
          <TailorPage aiAvailable={rewrite.available} />
        </div>
        {tab === "applications" && <ApplicationsPage />}
      </main>
    </div>
  );
}
