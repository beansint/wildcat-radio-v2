// hls.js publishes no types for its light entry, whose API is the full one minus unused features.
declare module "hls.js/light" {
  export { default } from "hls.js";
}
