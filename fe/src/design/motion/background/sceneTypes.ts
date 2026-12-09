export type SceneSize = { width: number; height: number };
export type SceneEffect = {
  update: (time: number) => void;
  resize?: () => void;
};
export const randomBetween = (minimum: number, maximum: number) =>
  minimum + Math.random() * (maximum - minimum);
export const clamp = (value: number) => Math.max(0, Math.min(1, value));
export function smoothstep(value: number) {
  const amount = clamp(value);
  return amount * amount * (3 - 2 * amount);
}
