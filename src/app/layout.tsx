import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "GrabTube — YouTube video & audio downloader",
  description:
    "Paste a YouTube link and save it as an MP4 video or an MP3, M4A, Opus or WAV audio file. Progress tracked server side, files streamed straight to your browser.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#070b16] text-slate-100 antialiased selection:bg-rose-500/30">
        <div className="pointer-events-none fixed inset-0 -z-10">
          <div className="absolute -top-40 left-1/2 h-[38rem] w-[38rem] -translate-x-1/2 rounded-full bg-rose-600/25 blur-[120px]" />
          <div className="absolute top-1/3 -right-32 h-[30rem] w-[30rem] rounded-full bg-indigo-600/25 blur-[120px]" />
          <div className="absolute bottom-0 -left-32 h-[26rem] w-[26rem] rounded-full bg-fuchsia-600/20 blur-[130px]" />
        </div>
        {children}
      </body>
    </html>
  );
}
