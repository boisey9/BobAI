"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./daily-workspace.module.css";

const sections = [
  ["today", "Today"], ["overview", "System state"], ["task-manager", "Tasks"], ["project-state", "Project workspace"],
  ["approvals", "Approvals"], ["interfaces", "Connections"], ["release-health", "Implementation evidence"], ["activity", "Activity"],
] as const;

const shortcuts = [
  ["today", "Today", "M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 15h3"],
  ["task-manager", "Tasks", "M3 6l2 2 3-4 M12 6h9 M3 16l2 2 3-4 M12 16h9"],
  ["approvals", "Approvals", "M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5z M8 11l3 3 5-5"],
  ["chat", "Chat", "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4H3V6a2 2 0 0 1 2-2z M8 9h8 M8 13h5"],
] as const;

function Icon({ path }: { path: string }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

export function DailyNavigation({ project, mobile = false, tools }: {
  project: string; mobile?: boolean; tools?: ReactNode;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const element = menu.current;
    if (!element) return;
    function dismiss(event: Event) {
      if (element?.open && event.target instanceof Node && !element.contains(event.target)) {
        element.open = false;
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, []);
  const [active, setActive] = useState<string>("today");
  useEffect(() => {
    let frame = 0;
    function inspect() {
      frame = 0;
      const positions = sections.map(([id]) => ({ id, top: document.getElementById(id)?.getBoundingClientRect().top }))
        .filter((item): item is { id: typeof sections[number][0]; top: number } => item.top !== undefined)
        .sort((a, b) => a.top - b.top);
      setActive(positions.filter(item => item.top <= 180).at(-1)?.id ?? positions[0]?.id ?? "today");
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(inspect); };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", schedule); window.removeEventListener("resize", schedule); window.removeEventListener("hashchange", schedule); };
  }, []);
  const chat = `/chat?project=${encodeURIComponent(project)}`;
  const destinations = mobile ? sections.filter(([id]) => !shortcuts.some(([shortcut]) => shortcut === id)) : sections;
  const links = (
    <>
      {destinations.map(([id, label]) => <a key={id} className={`nav-link${active === id ? " active" : ""}`} href={`#${id}`} aria-current={active === id ? "location" : undefined}>{label}</a>)}
      {!mobile && <Link className="nav-link" href={chat}>Talk to Bob</Link>}
      <Link className="nav-link" href={`/account?project=${encodeURIComponent(project)}`}>Settings &amp; access</Link>
    </>
  );
  if (!mobile) return <nav className="desktop-navigation" aria-label="Control Center navigation">{links}</nav>;

  return <nav className={styles.mobileNavigation} aria-label="Mobile workspace navigation">
    <details ref={menu} className={styles.menu} onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary><Icon path="M3 6h18 M3 12h18 M3 18h18" /> Menu</summary>
      <div className={styles.menuPanel} onClick={event => {
        if (event.target instanceof Element && event.target.closest("a") && menu.current) {
          menu.current.open = false;
        }
      }}>
        {links}
        {tools}
      </div>
    </details>
    <div className={styles.shortcuts}>
      {shortcuts.map(([id, label, path]) => id === "chat"
        ? <Link key={id} href={chat} aria-label="Chat with Bob"><Icon path={path} />{label}</Link>
        : <a key={id} href={`#${id}`} aria-current={active === id ? "location" : undefined}><Icon path={path} />{label}</a>)}
    </div>
  </nav>;
}
