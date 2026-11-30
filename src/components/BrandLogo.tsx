export function BrandLogo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="16 24 100 82" aria-hidden="true">
      <path fill="#6B1F2A" d="M30 26h50c6.6 0 12 5.4 12 12v52c0 6.6-5.4 12-12 12H30c-6.6 0-12-5.4-12-12V38c0-6.6 5.4-12 12-12Z" />
      <path fill="#8B3440" d="M30 26h50c6.6 0 12 5.4 12 12v8H18v-8c0-6.6 5.4-12 12-12Z" />
      <path fill="#F7F0E5" d="M34 58h26a5 5 0 0 1 0 10H34a5 5 0 0 1 0-10Zm0 18h16a5 5 0 0 1 0 10H34a5 5 0 0 1 0-10Z" />
      <circle cx="88" cy="84" r="22" fill="#DCEBDD" />
      <circle cx="88" cy="84" r="15" fill="none" stroke="#1F5A45" strokeWidth="4" />
      <path fill="#1F5A45" d="M85 74h6v20h-6z" />
    </svg>
  );
}
