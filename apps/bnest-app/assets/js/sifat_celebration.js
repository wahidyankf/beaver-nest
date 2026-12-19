const celebrationShapes = ["star", "dot", "diamond", "spark"];

/** How many confetti pieces one celebration throws. */
const CONFETTI_COUNT = 14;
/** Each piece drifts sideways by up to half this many pixels, either way. */
const HORIZONTAL_SPREAD_PX = 260;
/** Each piece rises at least this many pixels... */
const MIN_RISE_PX = 90;
/** ...plus up to this many more. */
const EXTRA_RISE_PX = 230;
/** Each piece turns by up to half this many degrees, either way. */
const ROTATION_SPREAD_DEG = 520;

/** The middle of `Math.random()`'s range. */
const RANDOM_MIDPOINT = 0.5;

/**
 * A random number from -0.5 to 0.5, so a spread is shared evenly between the two directions.
 * @returns {number}
 */
const centredRandom = () => Math.random() - RANDOM_MIDPOINT;

const reducedMotionPreferred = () =>
  globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * @template T - the type of the list's items
 * @param {T[]} items
 * @returns {T}
 */
export const randomItem = (items) => {
  const item = items[Math.floor(Math.random() * items.length)];

  if (item === undefined) {
    throw new Error("Cannot select from an empty list");
  }

  return item;
};

const createConfetti = () => {
  const piece = document.createElement("i");
  const horizontalDistance = Math.round(centredRandom() * HORIZONTAL_SPREAD_PX);
  const verticalDistance = -(
    MIN_RISE_PX + Math.round(Math.random() * EXTRA_RISE_PX)
  );
  const rotation = Math.round(centredRandom() * ROTATION_SPREAD_DEG);

  piece.className = `sifat-confetti is-${randomItem(celebrationShapes)}`;
  piece.style.setProperty("--celebration-x", `${horizontalDistance}px`);
  piece.style.setProperty("--celebration-y", `${verticalDistance}px`);
  piece.style.setProperty("--celebration-rotation", `${rotation}deg`);
  piece.addEventListener("animationend", () => piece.remove(), { once: true });

  return piece;
};

export const celebrateSifatAnswer = () => {
  if (reducedMotionPreferred()) {
    return;
  }

  const container = document.querySelector("#sifat-celebrations");
  if (!container) {
    return;
  }

  const pieces = Array.from({ length: CONFETTI_COUNT }, createConfetti);
  container.replaceChildren(...pieces);

  requestAnimationFrame(() => {
    for (const piece of pieces) {
      piece.classList.add("is-flying");
    }
  });
};
