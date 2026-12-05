import { createFileRoute } from "@tanstack/react-router";
import { Download, Apple, MonitorSmartphone } from "lucide-react";

import { Button } from "@/components/ui/button";
import terrierHappy from "@/assets/terrier-happy.webp";
import terrierSniff from "@/assets/terrier-sniff.webp";
import terrierSleep from "@/assets/terrier-sleep.webp";
import terrierCurious from "@/assets/terrier-curious.webp";
import winZip from "@/assets/Terrier-v0.3.0-network-Windows.zip.asset.json";
import macArmZip from "@/assets/Terrier-v0.3.0-network-Mac-AppleChip.zip.asset.json";
import macIntelZip from "@/assets/Terrier-v0.3.0-network-Mac-Intel.zip.asset.json";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Terrier – a kis hálózat-szimatoló kutyus" },
      {
        name: "description",
        content:
          "Terrier egy cuki kis kutyus a gépeden, aki a háttérben szimatolja a színház hálózatát, és segít megérteni a net gondjait.",
      },
      { property: "og:title", content: "Terrier – a kis hálózat-szimatoló kutyus" },
      {
        property: "og:description",
        content: "Töltsd le Windowsra vagy Macre, és Terrier elkezd tanulni a színház hálózatáról.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const mb = (n: number) => `${Math.round(n / 1e6)} MB`;

const downloads = [
  { title: "Windows 10 / 11", note: "Bármilyen Windowsos laptopra", asset: winZip, Icon: MonitorSmartphone, tone: "bg-sky" },
  { title: "Mac – Apple chip", note: "M1, M2, M3, M4 (2020 utáni Macek)", asset: macArmZip, Icon: Apple, tone: "bg-mint" },
  { title: "Mac – Intel", note: "Régebbi, Intel processzoros Macek", asset: macIntelZip, Icon: Apple, tone: "bg-lemon" },
];

const steps = [
  { img: terrierHappy, title: "Elindítod", text: "Dupla katt, a kutyus köszön, aztán elbújik a tálcán a rejtett ikonok közé." },
  { img: terrierSniff, title: "Szimatol", text: "A színház wifijét érezve csendben figyeli a netet, a routert, a wifiket és a kábeleket." },
  { img: terrierCurious, title: "Beszélgettek", text: "Kattints rá: elmondja, mi újság, és felírja a gondjaidat, megoldásaidat, kérdéseidet." },
  { img: terrierSleep, title: "Elköszön", text: "Ha kilépsz az épületből, vagy szólsz neki, szép estét kíván és alszik." },
];

function Index() {
  return (
    <div className="min-h-screen bg-candy-stripes text-foreground">
      <div className="h-6 bg-awning" />
      <main className="mx-auto max-w-5xl px-5 pb-20">
        <section className="flex flex-col items-center gap-8 pt-12 text-center md:flex-row md:text-left">
          <img
            src={terrierHappy}
            alt="Terrier, a kis yorkshire terrier kutyus"
            width={320}
            height={320}
            className="w-56 animate-bob drop-shadow-xl md:w-72"
          />
          <div className="flex-1">
            <p className="inline-block rounded-full border-[3px] border-card bg-primary px-4 py-1 font-display font-extrabold text-primary-foreground shadow-candy">
              🐾 Prototípus 0.3.0 · hálózati térképpel
            </p>
            <h1 className="mt-4 text-5xl font-extrabold leading-tight text-choco md:text-6xl">
              Szia, Terrier vagyok!
            </h1>
            <p className="mt-3 text-lg font-semibold text-muted-foreground">
              Egy kis kutyus a gépeden, aki a háttérben szimatolja a színház hálózatát. Nem figyel téged,
              csak a netet. És mindig szép napot kíván. ☀️
            </p>
          </div>
        </section>

        <section className="mt-14">
          <h2 className="text-3xl font-extrabold text-choco">Vigyél haza… vagyis be a színházba! 🎭</h2>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            {downloads.map(({ title, note, asset, Icon, tone }) => (
              <div
                key={title}
                className={`${tone} flex flex-col rounded-3xl border-4 border-card p-5 shadow-soft`}
              >
                <Icon className="h-8 w-8 text-choco" />
                <h3 className="mt-3 text-2xl font-extrabold text-choco">{title}</h3>
                <p className="mb-5 mt-1 font-semibold text-muted-foreground">{note}</p>
                <Button asChild variant="candy" size="xl" className="mt-auto">
                  <a href={asset.url} download={asset.original_filename}>
                    <Download /> Letöltés · {mb(asset.size)}
                  </a>
                </Button>
              </div>
            ))}
          </div>
          <p className="mt-4 font-semibold text-muted-foreground">
            Csomagold ki, és indítsd el a Terriert. A mappában lévő OLVASS-EL.txt lépésről lépésre
            elmondja, mit kell tenni, ha a gép elsőre óvatoskodik.
          </p>
        </section>

        <section className="mt-16">
          <h2 className="text-3xl font-extrabold text-choco">Így telik egy napja</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((s) => (
              <div key={s.title} className="rounded-3xl border-4 border-card bg-card/90 p-5 text-center shadow-soft">
                <img src={s.img} alt="" width={320} height={320} loading="lazy" className="mx-auto w-28" />
                <h3 className="mt-2 text-xl font-extrabold text-choco">{s.title}</h3>
                <p className="mt-1 text-sm font-semibold text-muted-foreground">{s.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-16 grid gap-4 md:grid-cols-2">
          <div className="rounded-3xl border-4 border-card bg-peach p-6 shadow-soft">
            <h2 className="text-2xl font-extrabold text-choco">🦴 A szimat-napló</h2>
            <p className="mt-2 font-semibold text-choco">
              Pár nap szimatolás után nyomd meg a „Napló mentése” gombot. Terrier egy fájlt tesz az
              Asztalra mindennel, amit tanult. Ezt töltsd fel, és abból fejlesztjük tovább, okosabbra.
            </p>
          </div>
          <div className="rounded-3xl border-4 border-card bg-pink-soft p-6 shadow-soft">
            <h2 className="text-2xl font-extrabold text-choco">🐶 Mit szimatol, és mit nem?</h2>
            <p className="mt-2 font-semibold text-choco">
              Szimatolja: internet, router, wifik és jelerősség, kábelek, kimaradások. Nem nézi: a
              képernyőt, a billentyűzetet és a fájljaidat. Minden a gépen marad, amíg el nem mented.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
