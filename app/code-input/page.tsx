"use client";

import CodeInput from "@/components/code-input";

const RIGHT_CODE = "246810";
const CHECK_TIME = 1000;

/** Stands in for a real server. */
async function checkCode(code: string) {
  await new Promise((resolve) => setTimeout(resolve, CHECK_TIME));
  return code === RIGHT_CODE;
}

export default function CodeInputDemo() {
  return (
    <main className="flex min-h-svh scheme-light flex-col items-center justify-center bg-white px-4 py-14 text-[#0b0b0c]">
      <p className="mb-[30px] text-center text-[16.5px] leading-normal text-balance text-[#62626a]">
        Here, <b className="font-[560] text-[#0b0b0c] tabular-nums">{RIGHT_CODE}</b> is right. Anything
        else is wrong.
      </p>
      <CodeInput theme="light" onComplete={checkCode} className="w-full" />
    </main>
  );
}
