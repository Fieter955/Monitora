"use client";

import Image from "next/image";
import Link from "next/link";
import {usePathname, useRouter} from "next/navigation";
import {useEffect, useRef, useState} from "react";
import {AssistantFloatingDrawer} from "@/components/ai/assistant-floating-drawer";
import {ChangePasswordModal} from "@/components/change-password-modal";
import {eyebrowClasses, iconButtonClasses} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import type {SystemCapabilities, User} from "@/lib/types";
import {Icon} from "./icons";

const navigation = [
  {href: "/", label: "Ringkasan", icon: "dashboard" as const},
  {href: "/website", label: "Website", icon: "globe" as const},
  {href: "/telemetri", label: "Perangkat Jaringan", icon: "telemetry" as const, adminOnly: true},
  {href: "/peta", label: "Denah Interaktif", icon: "map" as const, adminOnly: true},
  // Fitur /topologi dinonaktifkan sementara di frontend (lihat GEMINI.md).
  // {href: "/topologi", label: "Jalur Koneksi", icon: "topology" as const, advanced: true},
  {href: "/perangkat", label: "Perangkat", icon: "devices" as const, adminOnly: true},
  {href: "/alert", label: "Alert", icon: "alerts" as const},
  {href: "/laporan", label: "Laporan", icon: "reports" as const},
  {href: "/pengguna", label: "Pengguna", icon: "users" as const, adminOnly: true},
  {href: "/pengaturan", label: "Pengaturan", icon: "wrench" as const, adminOnly: true},
];

const navLinkClasses =
  "h-9 max-[820px]:min-h-11 max-[820px]:text-[15px] flex items-center gap-3 px-3 text-[#b8cad8] no-underline rounded-lg text-[14px] font-medium t-press hover:text-white hover:bg-white/[0.07]";

const SIDEBAR_STORAGE_KEY = "monitora:sidebar-open";

export function AppShell({children}: {children: React.ReactNode}) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const prevMenuOpenRef = useRef(false);

  const isLoginPage = pathname === "/login";

  useEffect(() => {
    if (isLoginPage || user) return;
    let cancelled = false;
    Promise.all([api<User>("/auth/me"), api<SystemCapabilities>("/system/capabilities")])
      .then(([currentUser, currentCapabilities]) => {
        if (cancelled) return;
        setUser(currentUser);
        setCapabilities(currentCapabilities);
      })
      .catch(() => {
        if (!cancelled) router.replace("/login");
      });
    return () => {
      cancelled = true;
    };
  }, [isLoginPage, router, user]);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 821px)");
    function handleChange(event: MediaQueryListEvent) {
      if (event.matches) setMenuOpen(false);
    }
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    const wasOpen = prevMenuOpenRef.current;
    prevMenuOpenRef.current = menuOpen;

    if (!menuOpen) {
      if (wasOpen && window.matchMedia("(max-width: 820px)").matches) {
        menuButtonRef.current?.focus();
      }
      return;
    }

    const isMobile = window.matchMedia("(max-width: 820px)").matches;
    const prevOverflow = document.body.style.overflow;
    if (isMobile) {
      document.body.style.overflow = "hidden";
      window.requestAnimationFrame(() => closeMenuButtonRef.current?.focus());
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      if (isMobile) {
        document.body.style.overflow = prevOverflow;
      }
    };
  }, [menuOpen]);

  useEffect(() => {
    const handleTouchStart = () => {
      // Listener kosong diperlukan agar iOS Safari mengaktifkan pseudo-class :active
    };
    document.addEventListener("touchstart", handleTouchStart, {passive: true});
    return () => document.removeEventListener("touchstart", handleTouchStart);
  }, []);

  function toggleDesktopSidebar() {
    setDesktopOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Abaikan jika penyimpanan lokal tidak tersedia
      }
      return next;
    });
  }

  async function logout() {
    await api("/auth/logout", {method: "POST"});
    setUser(null);
    setCapabilities(null);
    router.replace("/login");
    router.refresh();
  }

  if (isLoginPage) {
    return <>{children}</>;
  }

  if (!user) {
    return (
      <main
        className="min-h-screen grid content-center justify-items-center gap-3 text-ink-600"
        aria-live="polite"
      >
        <span
          className="size-7 border-2 border-line-strong border-t-blue-700 rounded-full animate-spin"
          aria-hidden="true"
        />
        <p className="m-0 text-[14px]">Menyiapkan ruang kerja…</p>
      </main>
    );
  }

  const activeNav = navigation.find((item) =>
    item.href === "/" ? pathname === "/" : pathname.startsWith(item.href),
  );

  return (
    <div className="min-h-screen">
      <a
        className="fixed z-[200] top-2 left-2 -translate-y-[150%] focus:translate-y-0 bg-white text-black px-3 py-2 border border-ink-900 rounded-md print:hidden"
        href="#main-content"
      >
        Lewati ke konten utama
      </a>
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-[248px] flex flex-col bg-navy-950 text-[#dce8f0] border-r border-white/[0.08] transition-[width,transform,visibility] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] print:hidden",
          "min-[821px]:translate-x-0 min-[821px]:visible",
          desktopOpen ? "min-[821px]:w-[248px]" : "min-[821px]:w-[68px]",
          menuOpen
            ? "max-[820px]:translate-x-0 max-[820px]:visible"
            : "max-[820px]:-translate-x-full max-[820px]:invisible",
        )}
        aria-label="Navigasi utama"
      >
        <div
          className={cn(
            "h-16 flex items-center gap-3 px-5 border-b border-white/10",
            !desktopOpen && "min-[821px]:justify-center min-[821px]:px-0",
          )}
        >
          <Image
            className={cn(
              "size-8 shrink-0 object-contain rounded-md",
              !desktopOpen && "min-[821px]:hidden",
            )}
            src="/logo.jpg"
            alt=""
            width={32}
            height={32}
            priority
          />
          {!desktopOpen && (
            <button
              type="button"
              className="hidden min-[821px]:inline-grid group relative size-9 place-items-center rounded-lg bg-transparent border border-transparent cursor-pointer t-press t-press-icon hover:bg-white/[0.08] focus-visible:bg-white/[0.08]"
              aria-label="Buka sidebar"
              onClick={toggleDesktopSidebar}
            >
              <Image
                className="size-8 shrink-0 object-contain rounded-md transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0"
                src="/logo.jpg"
                alt=""
                width={32}
                height={32}
                priority
              />
              <span
                className="absolute inset-0 grid place-items-center text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
                aria-hidden="true"
              >
                <Icon name="sidebar" />
              </span>
              <span
                role="tooltip"
                className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-3 px-2.5 py-1.5 rounded-md bg-navy-950 text-white text-[12px] font-medium whitespace-nowrap border border-white/10 shadow-lg opacity-0 -translate-x-1 transition-[opacity,transform] duration-150 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0 z-[60]"
              >
                Buka sidebar
              </span>
            </button>
          )}
          <div className={cn("min-w-0", !desktopOpen && "min-[821px]:hidden")}>
            <strong className="block text-white text-[16px] font-semibold tracking-[-0.01em] leading-none">
              Monitora
            </strong>
            <small className="block text-[#9db5c6] text-[12px] leading-4 mt-1">
              Balai Teknik Pantai
            </small>
          </div>
          {desktopOpen && (
            <button
              type="button"
              className={iconButtonClasses(
                "hidden min-[821px]:inline-grid ml-auto text-[#9db5c6] hover:text-white hover:bg-white/[0.08] hover:border-transparent",
              )}
              aria-label="Ringkas sidebar"
              title="Ringkas sidebar"
              onClick={toggleDesktopSidebar}
            >
              <Icon name="sidebar" />
            </button>
          )}
          <button
            ref={closeMenuButtonRef}
            className={iconButtonClasses(
              "hidden max-[820px]:inline-grid ml-auto text-[#9db5c6] hover:text-white hover:bg-white/[0.08] hover:border-transparent",
            )}
            aria-label="Tutup navigasi"
            onClick={() => setMenuOpen(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        <nav className="px-3 py-4 grid gap-1 content-start overflow-y-auto flex-1">
          {navigation
            .filter(
              (item) =>
                (!("adminOnly" in item) || !item.adminOnly || user.role === "admin") &&
                (!("advanced" in item) || capabilities?.advanced_topology),
            )
            .map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    navLinkClasses,
                    "group relative",
                    !desktopOpen && "min-[821px]:justify-center min-[821px]:px-0",
                    active && "text-white bg-white/[0.11] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]",
                  )}
                  aria-label={item.label}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMenuOpen(false)}
                >
                  <span className="w-4 shrink-0 inline-flex justify-center">
                    <Icon name={item.icon} />
                  </span>
                  <span className={cn("flex-1 truncate", !desktopOpen && "min-[821px]:hidden")}>
                    {item.label}
                  </span>
                  {active && (
                    <span
                      className={cn(
                        "size-1.5 rounded-full bg-[#38bdf8] shrink-0",
                        !desktopOpen && "min-[821px]:hidden",
                      )}
                      aria-hidden="true"
                    />
                  )}
                  {!desktopOpen && (
                    <span
                      role="tooltip"
                      className="hidden min-[821px]:block pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-3 px-2.5 py-1.5 rounded-md bg-navy-950 text-white text-[12px] font-medium whitespace-nowrap border border-white/10 shadow-lg opacity-0 -translate-x-1 transition-[opacity,transform] duration-150 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0 z-[60]"
                    >
                      {item.label}
                    </span>
                  )}
                </Link>
              );
            })}
        </nav>
        <div
          className={cn(
            "mt-auto px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-white/10 flex items-center gap-1.5 text-[#88a1b3] text-[12px] leading-4",
            !desktopOpen && "min-[821px]:justify-center min-[821px]:px-0",
          )}
          title={!desktopOpen ? "Made with ♥ by Fieter" : undefined}
        >
          <span className={cn(!desktopOpen && "min-[821px]:hidden")}>Made with</span>
          <span className="text-rose-400" aria-label="love">
            ♥
          </span>
          <span className={cn(!desktopOpen && "min-[821px]:hidden")}>by Fieter</span>
        </div>
      </aside>

      {menuOpen && (
        <button
          type="button"
          className="hidden max-[820px]:block fixed inset-0 z-40 w-full bg-[rgba(8,36,61,0.45)] border-0 t-scrim-in print:hidden"
          aria-label="Tutup navigasi"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <div
        className={cn(
          "min-h-screen transition-[margin-left] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] max-[820px]:ml-0 print:block print:m-0 print:p-0",
          desktopOpen ? "min-[821px]:ml-[248px]" : "min-[821px]:ml-[68px]",
        )}
      >
        <header className="sticky top-0 z-30 h-16 flex items-center px-8 max-[820px]:px-4 bg-surface/95 backdrop-blur-xs border-b border-line print:hidden">
          <button
            ref={menuButtonRef}
            className={iconButtonClasses("hidden max-[820px]:inline-grid mr-2")}
            aria-label={menuOpen ? "Tutup navigasi" : "Buka navigasi"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            <Icon name="menu" />
          </button>
          <div className="flex items-center gap-2 min-w-0 text-[13px]">
            <span className="text-ink-500 max-[820px]:hidden">Monitora</span>
            <span className="text-ink-500 max-[820px]:hidden" aria-hidden="true">
              /
            </span>
            <span className="font-medium text-ink-900 truncate">
              {activeNav?.label ?? "Monitoring Infrastruktur"}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span
              className="size-8 grid place-items-center text-navy-800 bg-blue-100 rounded-full text-[13px] font-semibold"
              aria-hidden="true"
            >
              {user.full_name.slice(0, 1).toUpperCase()}
            </span>
            <div className="grid min-w-[120px] max-[820px]:hidden">
              <strong className="text-[13px] font-medium leading-4 text-ink-900">
                {user.full_name}
              </strong>
              <small className="text-ink-500 text-[12px] leading-4">
                {user.role === "admin" ? "Administrator" : "Pengamat"}
              </small>
            </div>
            <button
              className={iconButtonClasses()}
              aria-label="Ubah kata sandi"
              title="Ubah kata sandi"
              onClick={() => setPasswordModalOpen(true)}
            >
              <Icon name="key" />
            </button>
            <button
              className={iconButtonClasses()}
              aria-label="Keluar dari aplikasi"
              title="Keluar"
              onClick={logout}
            >
              <Icon name="logout" />
            </button>
          </div>
        </header>
        <main
          id="main-content"
          className="max-w-[1480px] mx-auto px-8 max-[820px]:px-4 pt-6 pb-16 max-[820px]:pb-24 print:block print:m-0 print:p-0"
          tabIndex={-1}
        >
          {children}
        </main>
        {user.role === "admin" && <AssistantFloatingDrawer />}
        {passwordModalOpen && (
          <ChangePasswordModal onClose={() => setPasswordModalOpen(false)} />
        )}
      </div>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex items-end justify-between gap-6 mb-5 max-[620px]:items-start max-[620px]:flex-col max-[620px]:gap-4">
      <div>
        <p className={eyebrowClasses}>{eyebrow}</p>
        <h1 className="m-0 text-ink-900 font-semibold text-[clamp(24px,2.4vw,30px)] leading-[1.15] tracking-[-0.02em]">
          {title}
        </h1>
        <p className="max-w-[680px] mt-1 mb-0 text-ink-600 text-[14px] leading-5">
          {description}
        </p>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0 max-[620px]:w-full">
          {actions}
        </div>
      )}
    </header>
  );
}
