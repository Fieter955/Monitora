"use client";

import {type ReactNode, useCallback, useEffect, useSyncExternalStore} from "react";
import {
  getSoundEnabledServerSnapshot,
  getSoundEnabledSnapshot,
  hydrateSoundPreference,
  setSoundEnabled as setStoredSoundEnabled,
  subscribeSoundEnabled,
  tactileSound,
} from "@/lib/tactile-audio";

/** Hook untuk membaca dan mengubah status efek suara UI Monitora secara hydration-safe. */
export function useTactileSound() {
  const enabled = useSyncExternalStore(
    subscribeSoundEnabled,
    getSoundEnabledSnapshot,
    getSoundEnabledServerSnapshot,
  );

  const setEnabled = useCallback((next: boolean) => {
    setStoredSoundEnabled(next);
  }, []);

  const toggleEnabled = useCallback(() => {
    const next = !getSoundEnabledSnapshot();
    setStoredSoundEnabled(next);
    if (next) {
      tactileSound.toggle(true, {force: true});
    }
  }, []);

  return {enabled, setEnabled, toggleEnabled};
}

/** Provider global untuk aktivasi `:active` sentuh dan delegasi suara klik halus. */
export function TactileProvider({children}: {children: ReactNode}) {
  useEffect(() => {
    hydrateSoundPreference();

    const handleTouchStart = () => {
      // Listener kosong diperlukan agar iOS Safari mengaktifkan pseudo-class :active
    };

    const handleClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const explicit = target.closest<HTMLElement>("[data-tactile]");
      if (explicit) {
        const mode = explicit.dataset.tactile;
        if (mode === "none") return;
        if (mode === "tick") {
          tactileSound.tick();
          return;
        }
        if (mode === "click") {
          tactileSound.click();
          return;
        }
      }

      const interactive = target.closest<HTMLElement>(
        'button:not(:disabled), a[href], [role="tab"]',
      );
      if (!interactive) return;
      if (interactive.closest('[data-tactile="none"]')) return;
      if (interactive.getAttribute("aria-disabled") === "true") return;

      if (
        interactive.getAttribute("role") === "tab" ||
        interactive.hasAttribute("aria-pressed")
      ) {
        tactileSound.tick();
        return;
      }

      tactileSound.click();
    };

    document.addEventListener("touchstart", handleTouchStart, {passive: true});
    document.addEventListener("click", handleClick);

    return () => {
      document.removeEventListener("touchstart", handleTouchStart);
      document.removeEventListener("click", handleClick);
    };
  }, []);

  return <>{children}</>;
}
