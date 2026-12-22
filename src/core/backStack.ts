/** Stack of open inner layers so the Android back button closes them one by one. */
import { useEffect, useRef } from 'react';

const layers: Array<() => void> = [];

export function useBackLayer(active: boolean, close: () => void) {
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; });
  useEffect(() => {
    if (!active) return;
    const layer = () => closeRef.current();
    layers.push(layer);
    return () => {
      const index = layers.lastIndexOf(layer);
      if (index >= 0) layers.splice(index, 1);
    };
  }, [active]);
}

/** Close the most recently opened inner layer. Returns false when there is none. */
export function closeTopLayer(): boolean {
  const layer = layers[layers.length - 1];
  if (!layer) return false;
  layer();
  return true;
}
