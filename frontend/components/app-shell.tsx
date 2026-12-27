"use client";

import Image from "next/image";
import Link from "next/link";
import {usePathname, useRouter} from "next/navigation";
import {useCallback, useEffect, useRef, useState} from "react";
import {AssistantFloatingDrawer} from "@/components/ai/assistant-floating-drawer";
import {ChangePasswordModal} from "@/components/change-password-modal";
import {eyebrowClasses, iconButtonClasses} from "@/components/ui";
import {api} from "@/lib/api";
import {cn} from "@/lib/cn";
import {useMonitoraDataRefresh, useSimpleViewMode} from "@/lib/events";
import type {MonitoringSummary, SystemCapabilities, User} from "@/lib/types";
import {Icon} from "./icons";

type NavGroupKey = "monitoring" | "infra" | "system";

const NAV_GROUPS: Array<{key: NavGroupKey; label: string}> = [
  {key: "monitoring", label: "Pemantauan"},
  {key: "infra", label: "Infrastruktur"},
  {key: "system", label: "Administrasi"},
];

const navigation = [
  {href: "/", label: "Ringkasan", icon: "dashboard" as const, group: "monitoring" as NavGroupKey},
  {href: "/website", label: "Website", icon: "globe" as const, group: "monitoring" as NavGroupKey},
  {
    href: "/alert",
    label: "Gangguan & Peringatan",
    icon: "alerts" as const,
    group: "monitoring" as NavGroupKey,
  },
  {href: "/laporan", label: "Laporan", icon: "reports" as const, group: "monitoring" as NavGroupKey},
  // Fitur /topologi dinonaktifkan sementara di frontend (lihat GEMINI.md).
  // {href: "/topologi", label: "Jalur Koneksi", icon: "topology" as const, advanced: true, group: "infra" as NavGroupKey},
  {
    href: "/peta",
    label: "Denah Interaktif",
    icon: "map" as const,
    adminOnly: true,
    group: "infra" as NavGroupKey,
  },
  {
    href: "/perangkat",
    label: "Inventaris Perangkat",
    icon: "devices" as const,
    adminOnly: true,
    group: "infra" as NavGroupKey,
  },
  {
    href: "/telemetri",
    label: "Grafik Jaringan",
    icon: "telemetry" as const,
    adminOnly: true,
    group: "infra" as NavGroupKey,
  },
  {
    href: "/pengguna",
    label: "Pengguna",
    icon: "users" as const,
    adminOnly: true,
    group: "system" as NavGroupKey,
  },
  {
    href: "/pengaturan",
    label: "Pengaturan",
    icon: "wrench" as const,
    adminOnly: true,
    group: "system" as NavGroupKey,
  },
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
  const [activeAlertCount, setActiveAlertCount] = useState<number>(0);
  const [simpleView, setSimpleView] = useSimpleViewMode();
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const prevMenuOpenRef = useRef(false);

  const isLoginPage = pathname === "/login";

  const refreshAlertBadge = useCallback(async () => {
    try {
      const summary = await api<MonitoringSummary>("/monitoring/summary");
      setActiveAlertCount(summary.firing_alerts ?? 0);
    } catch {
      // Abaikan kegagalan badge agar tidak mengganggu navigasi utama
    }
  }, []);

  useEffect(() => {
    if (isLoginPage || !user) return;
    const initial = window.setTimeout(() => void refreshAlertBadge(), 0);
    const timer = window.setInterval(() => void refreshAlertBadge(), 30_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [isLoginPage, refreshAlertBadge, user]);

  useMonitoraDataRefresh(() => {
    if (!isLoginPage && user) {
      void refreshAlertBadge();
    }
  });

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

  const isAdmin = user.role === "admin";
  const showAdminUI = isAdmin && !simpleView;
  const activeNav = navigation.find((item) =>
    item.href === "/" ? pathname === "/" : pathname.startsWith(item.href),
  );

  function toggleSimpleView() {
    const next = !simpleView;
    setSimpleView(next);
    if (
      next &&
      ["/peta", "/perangkat", "/telemetri", "/pengguna", "/pengaturan"].some((route) =>
        pathname.startsWith(route),
      )
    ) {
      router.push("/");
    }
  }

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
          {(() => {
            const visibleItems = navigation.filter(
              (item) =>
                (!("adminOnly" in item) || !item.adminOnly || showAdminUI) &&
                (!("advanced" in item) || capabilities?.advanced_topology),
            );
            const showGroupHeaders = showAdminUI;
            const groups = showGroupHeaders
              ? NAV_GROUPS.map((group) => ({
                  ...group,
                  items: visibleItems.filter((item) => item.group === group.key),
                })).filter((group) => group.items.length > 0)
              : [{key: "monitoring" as NavGroupKey, label: "", items: visibleItems}];

            return groups.map((group, groupIdx) => (
              <div key={group.key} className="grid gap-1">
                {showGroupHeaders && group.label && (
                  <>
                    {groupIdx > 0 && (
                      <div
                        aria-hidden="true"
                        className={cn(
                          "border-t border-white/10 my-1.5",
                          desktopOpen && "min-[821px]:hidden",
                        )}
                      />
                    )}
                    <p
                      className={cn(
                        "m-0 px-3 pt-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#83a0b4] first:pt-0",
                        groupIdx === 0 && "pt-0",
                        !desktopOpen && "min-[821px]:hidden",
                      )}
                    >
                      {group.label}
                    </p>
                  </>
                )}
                {group.items.map((item) => {
                  const active =
                    item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                  const isAlertItem = item.href === "/alert";
                  const showBadge = isAlertItem && activeAlertCount > 0;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        navLinkClasses,
                        "group relative",
                        !desktopOpen && "min-[821px]:justify-center min-[821px]:px-0",
                        active &&
                          "text-white bg-white/[0.11] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]",
                      )}
                      aria-label={
                        showBadge
                          ? `${item.label} (${activeAlertCount} aktif)`
                          : item.label
                      }
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMenuOpen(false)}
                    >
                      <span className="w-4 shrink-0 inline-flex justify-center">
                        <Icon name={item.icon} />
                      </span>
                      <span className={cn("flex-1 truncate", !desktopOpen && "min-[821px]:hidden")}>
                        {item.label}
                      </span>
                      {showBadge && (
                        <>
                          <span
                            className={cn(
                              "px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[11px] font-semibold tabular-nums leading-none shrink-0",
                              !desktopOpen && "min-[821px]:hidden",
                            )}
                          >
                            {activeAlertCount}
                          </span>
                          <span
                            aria-hidden="true"
                            className={cn(
                              "hidden size-2 rounded-full bg-rose-500 absolute top-1.5 right-1.5",
                              !desktopOpen && "min-[821px]:block",
                            )}
                          />
                        </>
                      )}
                      {active && !showBadge && (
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
                          {showBadge ? `${item.label} (${activeAlertCount})` : item.label}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            ));
          })()}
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
            {isAdmin && (
              <button
                type="button"
                aria-pressed={simpleView}
                onClick={toggleSimpleView}
                title={
                  simpleView
                    ? "Kembali ke tampilan teknis lengkap Administrator"
                    : "Beralih ke tampilan ringkas ramah pimpinan / layar rapat"
                }
                className={cn(
                  "h-9 max-[640px]:size-10 px-2.5 max-[640px]:px-0 inline-flex items-center justify-center gap-1.5 rounded-lg text-[12.5px] font-medium border cursor-pointer t-press whitespace-nowrap",
                  simpleView
                    ? "bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100"
                    : "bg-surface text-ink-700 border-line-strong hover:text-ink-950 hover:bg-surface-subtle",
                )}
              >
                <Icon name={simpleView ? "eye-off" : "eye"} className="w-4 h-4" />
                <span className="max-[640px]:hidden">
                  {simpleView ? "Mode Ringkas: Aktif" : "Tampilan Ringkas"}
                </span>
              </button>
            )}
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
                {user.role === "admin"
                  ? simpleView
                    ? "Admin · Mode Ringkas"
                    : "Administrator"
                  : "Pemantau Layanan"}
              </small>
            </div>
            <button
              className={iconButtonClasses()}
              aria-label="Ubah kata sandi"
              title="Ubah kata sandi akun"
              onClick={() => setPasswordModalOpen(true)}
            >
              <Icon name="key" />
            </button>
            <button
              className="h-9 max-[640px]:size-10 px-2.5 max-[640px]:px-0 inline-flex items-center justify-center gap-1.5 rounded-lg text-[13px] font-medium text-ink-700 bg-transparent hover:text-ink-950 hover:bg-surface-subtle border border-transparent hover:border-line cursor-pointer t-press"
              aria-label="Keluar dari aplikasi"
              title="Keluar dari aplikasi"
              onClick={logout}
            >
              <Icon name="logout" />
              <span className="max-[640px]:hidden">Keluar</span>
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
        {showAdminUI && <AssistantFloatingDrawer />}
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
