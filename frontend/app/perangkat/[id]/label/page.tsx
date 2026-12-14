"use client";

import Image from "next/image";
import Link from "next/link";
import {useParams} from "next/navigation";
import {useEffect, useState} from "react";
import QRCode from "qrcode";
import {AppShell, PageHeader} from "@/components/app-shell";
import {buttonClasses} from "@/components/ui";
import {api} from "@/lib/api";
import type {Device, Location} from "@/lib/types";

export default function DeviceLabelPage() {
  const params = useParams<{id: string}>();
  const [device, setDevice] = useState<Device | null>(null);
  const [locations, setLocations] = useState<Location[]>([]);
  const [qr, setQr] = useState("");

  useEffect(() => {
    const id = Number(params.id);
    if (!id) return;
    Promise.all([api<Device>(`/devices/${id}`), api<Location[]>("/locations")])
      .then(([item, locationData]) => {
        setDevice(item);
        setLocations(locationData);
        return QRCode.toDataURL(`${window.location.origin}/perangkat?device=${id}`, {
          width: 320,
          margin: 1,
          errorCorrectionLevel: "M",
        });
      })
      .then(setQr);
  }, [params.id]);

  return (
    <AppShell>
      <div className="print:hidden">
        <PageHeader
          eyebrow="Inventaris fisik"
          title="Label perangkat"
          description="Cetak dan tempel label ini pada perangkat yang sesuai"
          actions={
            <>
              <Link className={buttonClasses()} href="/perangkat">
                Kembali
              </Link>
              <button className={buttonClasses({variant: "primary"})} onClick={() => window.print()}>
                Cetak label
              </button>
            </>
          }
        />
      </div>
      {device ? (
        <section
          className="max-w-[880px] grid grid-cols-[minmax(0,1fr)_250px] max-[760px]:grid-cols-1 gap-6 my-[30px] mx-auto max-[760px]:m-4 p-7 max-[760px]:p-[18px] text-[#081f33] bg-white border-[3px] border-[#081f33] rounded-[10px] print:w-[170mm] print:max-w-none print:m-0 print:border-black print:break-inside-avoid"
          aria-label={`Label ${device.name}`}
        >
          <div>
            <p className="mt-0 mb-3 text-[12px] font-semibold tracking-[0.04em]">
              MONITORA · ASET JARINGAN
            </p>
            <h1 className="m-0 font-semibold text-[40px] leading-none">
              {device.asset_tag || device.name}
            </h1>
            <h2 className="mt-2 mb-5 font-medium text-[20px]">{device.name}</h2>
            <dl className="grid gap-2 m-0 [&>div]:grid [&>div]:grid-cols-[112px_1fr] [&>div]:gap-3 [&_dt]:text-[12px] [&_dt]:font-medium [&_dd]:m-0 [&_dd]:text-[12px] [&_dd]:tabular-nums">
              <div>
                <dt>Lokasi</dt>
                <dd>{locationPath(device.room_id, locations) || device.location || "Belum dicatat"}</dd>
              </div>
              <div>
                <dt>Rak/patokan</dt>
                <dd>{device.physical_group || "—"}</dd>
              </div>
              <div>
                <dt>Posisi</dt>
                <dd>{device.physical_position || "—"}</dd>
              </div>
              <div>
                <dt>Alamat</dt>
                <dd>{device.address}</dd>
              </div>
            </dl>
          </div>
          {qr && (
            <div className="grid place-items-center content-center gap-[7px] border-l border-[#94a3ad] max-[760px]:border-l-0 max-[760px]:border-t max-[760px]:pt-4">
              <Image
                unoptimized
                width={210}
                height={210}
                className="size-[210px] print:size-[48mm]"
                src={qr}
                alt="QR menuju detail perangkat"
              />
              <small className="text-[9px] text-center">
                Pindai untuk membuka kondisi perangkat
              </small>
            </div>
          )}
        </section>
      ) : (
        <p className="min-h-[126px] flex items-center justify-center gap-3 p-6 text-ink-600 m-0">
          Memuat label…
        </p>
      )}
    </AppShell>
  );
}

function locationPath(id: number | null, locations: Location[]) {
  const names: string[] = [];
  let current = id;
  while (current != null) {
    const item = locations.find((entry) => entry.id === current);
    if (!item) break;
    names.unshift(item.name);
    current = item.parent_id;
  }
  return names.join(" / ");
}
