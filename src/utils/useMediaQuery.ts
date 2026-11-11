import { useEffect, useState } from "react";

/** Подписка на медиазапрос: `true`, пока он выполняется. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && window.matchMedia?.(query).matches === true
  );

  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);

  return matches;
}

/** Ширина, с которой включается десктопная раскладка (как `lg:` у Tailwind). */
export const DESKTOP_QUERY = "(min-width: 1024px)";
