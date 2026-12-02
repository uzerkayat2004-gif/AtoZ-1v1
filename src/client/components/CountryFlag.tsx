import { getCountryByCode } from '../../shared/countries';
import { BUNDLED_FLAGS } from './flagSvgMap';

type CountryFlagProps = {
  code?: string | null | undefined;
  size?: 'inline' | 'podium' | undefined;
  className?: string | undefined;
};

export function CountryFlag({
  code,
  size = 'inline',
  className = '',
}: CountryFlagProps) {
  const country = getCountryByCode(code);
  const entry = BUNDLED_FLAGS[country.code] ?? BUNDLED_FLAGS['US'];
  const width = size === 'podium' ? 20 : 16;
  const height = size === 'podium' ? 15 : 12;

  if (!entry) {
    return (
      <span
        className={`inline-block shrink-0 font-mono text-[10px] font-bold text-ink-2 ${className}`}
        title={country.name}
      >
        {country.code}
      </span>
    );
  }

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[2px] ring-1 ring-black/15 shadow-2xs dark:ring-white/20 ${className}`}
      style={{ width: `${width}px`, height: `${height}px` }}
      title={country.name}
      role="img"
      aria-label={country.name}
    >
      <svg
        viewBox="0 0 640 480"
        width={width}
        height={height}
        className="block h-full w-full"
        aria-hidden="true"
        // Safe: static build-time bundled SVGs from local flag-icons package
        dangerouslySetInnerHTML={{ __html: entry.inner }}
      />
    </span>
  );
}
