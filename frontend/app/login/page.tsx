"use client";

import Image from "next/image";
import {FormEvent, useEffect, useState} from "react";
import {useRouter} from "next/navigation";
import {
  buttonClasses,
  fieldClasses,
  fieldLabelClasses,
  formErrorClasses,
  inputClasses,
} from "@/components/ui";
import {api, ApiError} from "@/lib/api";
import {cn} from "@/lib/cn";
import {tactileSound} from "@/lib/tactile-audio";
import type {User} from "@/lib/types";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [shakeKey, setShakeKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api<User>("/auth/me")
      .then(() => router.replace("/"))
      .catch(() => undefined);
  }, [router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await api<User>("/auth/login", {
        method: "POST",
        body: JSON.stringify({username, password}),
      });
      tactileSound.success();
      router.replace("/");
      router.refresh();
    } catch (reason) {
      tactileSound.error();
      setShakeKey((k) => k + 1);
      setError(reason instanceof ApiError ? reason.message : "Tidak dapat terhubung ke server");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen grid grid-cols-[minmax(340px,0.9fr)_minmax(440px,1.1fr)] max-[820px]:grid-cols-1 bg-surface">
      <section
        className="flex flex-col justify-between p-12 lg:p-16 max-[820px]:min-h-0 max-[820px]:px-5 max-[820px]:py-6 text-[#e6f1f8] bg-navy-950"
        aria-labelledby="product-title"
      >
        <div className="flex items-center gap-3">
          <Image
            className="size-9 shrink-0 object-contain rounded-md"
            src="/logo.jpg"
            alt=""
            width={36}
            height={36}
            priority
          />
          <div>
            <strong className="block text-white text-[16px] font-semibold leading-none">
              Monitora
            </strong>
            <span className="block text-[#9db5c6] text-[12px] leading-4 mt-1">
              Balai Teknik Pantai
            </span>
          </div>
        </div>
        <div className="max-w-[520px] my-8 max-[820px]:my-4">
          <p className="mb-3 max-[820px]:mb-1.5 text-[#6cc1ed] text-[13px] font-medium">
            Portal Monitoring Infrastruktur
          </p>
          <h1
            id="product-title"
            className="m-0 text-white font-semibold text-[clamp(32px,4vw,48px)] max-[820px]:text-[28px] max-[620px]:text-[24px] leading-[1.1] tracking-[-0.025em]"
          >
            Kondisi layanan, terlihat dalam satu tempat
          </h1>
          <p className="mt-4 max-[820px]:mt-2 mb-0 max-w-[440px] text-[#adc2d1] text-[15px] leading-6 max-[620px]:text-[14px]">
            Pantau server, jaringan, dan layanan digital kantor untuk penanganan gangguan yang lebih
            cepat.
          </p>
        </div>
        <p className="m-0 text-[#88a1b3] text-[12px] leading-4 max-[820px]:hidden">
          Akses terbatas untuk petugas yang berwenang
        </p>
      </section>

      <section
        className="grid place-items-center p-8 max-[820px]:items-start max-[820px]:py-6 max-[620px]:px-5 bg-canvas"
        aria-labelledby="login-title"
      >
        <div className="w-[min(400px,100%)]">
          <h2 id="login-title" className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-ink-900">
            Masuk ke portal
          </h2>
          <p className="mt-1.5 mb-6 text-ink-600 text-[14px] leading-5">
            Gunakan akun internal dari administrator
          </p>
          <form onSubmit={submit} className="grid gap-4">
            {error && (
              <div key={shakeKey} className={cn(formErrorClasses, "t-error-shake")} role="alert">
                {error}
              </div>
            )}
            <div className={fieldClasses}>
              <label htmlFor="username" className={fieldLabelClasses}>
                Nama pengguna
              </label>
              <input
                id="username"
                name="username"
                className={inputClasses}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                required
                minLength={3}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
            <div className={fieldClasses}>
              <label htmlFor="password" className={fieldLabelClasses}>
                Kata sandi
              </label>
              <input
                id="password"
                name="password"
                className={inputClasses}
                type="password"
                autoComplete="current-password"
                required
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <button
              className={cn(buttonClasses({variant: "primary"}), "w-full h-10 mt-2")}
              type="submit"
              disabled={submitting}
            >
              {submitting ? "Memeriksa akun…" : "Masuk"}
            </button>
          </form>
          <p className="mt-6 pt-4 text-ink-500 border-t border-line text-[12px] leading-4">
            Hubungi administrator TI jika akun terkunci atau kata sandi perlu diatur ulang
          </p>
        </div>
      </section>
    </main>
  );
}
