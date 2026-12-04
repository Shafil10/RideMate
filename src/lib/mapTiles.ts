// One basemap for every map in the app: standard OpenStreetMap tiles (free, no
// key). global.css mutes their colours (.leaflet-tile-pane filter) for a calmer,
// ride-hailing-style look, so the route and pins stand out. Attribution is shown
// in the corner of the full-size maps.
export const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
export const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const DHAKA_CENTER: [number, number] = [23.8103, 90.4125];
