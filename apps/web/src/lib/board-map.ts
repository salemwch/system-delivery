import type { FeatureCollection } from "geojson";
import { LngLatBounds, Map as MapLibreMap, NavigationControl, setWorkerUrl } from "maplibre-gl";
import type { GeoJSONSource, StyleSpecification } from "maplibre-gl";

import { ALL_PINS, pinImage } from "./map-pins";
import type { Pin } from "./map-pins";

// Asked for by MapLibre 6 of anyone who bundles it: it cannot find its worker
// from inside a bundle by itself.
setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());

export interface MapMark {
  /** What {@link BoardMapOptions.onSelect} is given back. */
  readonly key: string;
  readonly pin: Pin;
  readonly lat: number;
  readonly lng: number;
  /** Degrees clockwise from north. Only a driver points anywhere. */
  readonly heading?: number;
  /** Written under the mark. */
  readonly label?: string;
}

interface BoardMapOptions {
  readonly styleUrl: string | null;
  readonly texts: {
    readonly title: string;
    readonly zoomIn: string;
    readonly zoomOut: string;
    readonly scrollHelp: string;
    readonly touchHelp: string;
  };
  readonly onSelect: (key: string | null) => void;
}

const PLAIN_GROUND: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: "ground", type: "background", paint: { "background-color": "#e8edf2" } }],
};

/** Tunisia, until there is something of the courier's to look at. */
const HOME = { center: [9.6, 34.2] as [number, number], zoom: 5.5 };

const LABEL_FONT = "600 24px system-ui, 'Segoe UI', sans-serif";

/**
 * The live map, apart from React: MapLibre owns its canvas and is told what to
 * draw. Every mark is a WebGL symbol. DOM markers stop being usable at a few
 * hundred, and a busy morning has two thousand (docs/08 §2).
 */
export class BoardMap {
  private readonly map: MapLibreMap;
  private readonly ready: Promise<void>;
  private readonly labels = new Set<string>();

  /** @throws when the browser offers no WebGL. */
  constructor(container: HTMLElement, { styleUrl, texts, onSelect }: BoardMapOptions) {
    this.map = new MapLibreMap({
      container,
      style: styleUrl ?? PLAIN_GROUND,
      ...HOME,
      maxZoom: 18,
      dragRotate: false,
      pitchWithRotate: false,
      // The map fills the width of a page people scroll past.
      cooperativeGestures: true,
      locale: {
        "Map.Title": texts.title,
        "NavigationControl.ZoomIn": texts.zoomIn,
        "NavigationControl.ZoomOut": texts.zoomOut,
        "CooperativeGesturesHandler.WindowsHelpText": texts.scrollHelp,
        "CooperativeGesturesHandler.MacHelpText": texts.scrollHelp,
        "CooperativeGesturesHandler.MobileHelpText": texts.touchHelp,
      },
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    this.map.on("click", (event) => {
      const [hit] = this.map.queryRenderedFeatures(event.point, { layers: ["drivers", "places"] });
      const key: unknown = hit?.properties["key"];
      onSelect(typeof key === "string" ? key : null);
    });
    for (const layer of ["places", "drivers"]) {
      this.map.on("mouseenter", layer, () => {
        this.map.getCanvas().style.cursor = "pointer";
      });
      this.map.on("mouseleave", layer, () => {
        this.map.getCanvas().style.cursor = "";
      });
    }
    this.ready = this.prepare(styleUrl !== null);
  }

  /** Hubs, parcels and stops: they change when the board does. */
  async showPlaces(marks: readonly MapMark[]): Promise<void> {
    await this.ready;
    await this.source("places")?.setData(collection(marks));
  }

  /** Apart, because they move every second and the rest does not. */
  async showDrivers(marks: readonly MapMark[]): Promise<void> {
    await this.ready;
    for (const { label } of marks) {
      if (label !== undefined && !this.labels.has(label)) {
        this.labels.add(label);
        const image = drawLabel(label);
        if (image !== null) {
          this.map.addImage(labelImage(label), image, { pixelRatio: 2 });
        }
      }
    }
    await this.source("drivers")?.setData(collection(marks));
  }

  fit(marks: readonly MapMark[]): void {
    const bounds = marks.reduce((box, { lng, lat }) => box.extend([lng, lat]), new LngLatBounds());
    if (!bounds.isEmpty()) {
      this.map.fitBounds(bounds, { padding: 48, maxZoom: 14, animate: false });
    }
  }

  destroy(): void {
    this.map.remove();
  }

  private async prepare(hasStreets: boolean): Promise<void> {
    if (hasStreets) {
      // The provider is down, or the key has expired. Nothing has been drawn yet,
      // and the pins matter more than the streets under them.
      const givesUp = () => this.map.setStyle(PLAIN_GROUND);
      this.map.once("error", givesUp);
      void this.map.once("style.load").then(() => this.map.off("error", givesUp));
    }
    await Promise.all([
      this.map.once("style.load"),
      ...ALL_PINS.map(async (pin) => {
        const image = new Image();
        image.src = pinImage(pin);
        await image.decode();
        this.map.addImage(pin, image, { pixelRatio: 2 });
      }),
    ]);
    for (const id of ["places", "drivers"]) {
      this.map.addSource(id, { type: "geojson", data: collection([]) });
      this.map.addLayer({
        id,
        type: "symbol",
        source: id,
        layout: {
          "icon-image": ["get", "pin"],
          "icon-size": id === "drivers" ? 0.9 : 0.65,
          "icon-rotate": ["get", "heading"],
          // Two parcels in one building are two marks, not one and a gap.
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
      });
    }
    this.map.addLayer({
      id: "names",
      type: "symbol",
      source: "drivers",
      filter: ["has", "name"],
      layout: {
        // Drawn as an image, not as text: a tile provider's style brings its own
        // fonts, and asking one for a font it lacks draws nothing at all.
        "icon-image": ["get", "name"],
        "icon-offset": [0, 28],
        "icon-allow-overlap": false,
      },
    });
  }

  private source(id: string): GeoJSONSource | undefined {
    return this.map.getSource<GeoJSONSource>(id);
  }
}

function labelImage(label: string): string {
  return `name:${label}`;
}

function collection(marks: readonly MapMark[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: marks.map(({ key, pin, lat, lng, heading, label }) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lng, lat] },
      properties: {
        key,
        pin,
        heading: heading ?? 0,
        ...(label === undefined ? {} : { name: labelImage(label) }),
      },
    })),
  };
}

/** A name on a white plate, at twice its size for sharp screens. */
function drawLabel(label: string): ImageData | null {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (context === null) {
    return null;
  }
  context.font = LABEL_FONT;
  canvas.width = Math.ceil(context.measureText(label).width) + 20;
  canvas.height = 36;
  // Resizing a canvas resets it, font included.
  context.font = LABEL_FONT;
  context.fillStyle = "rgb(255 255 255 / 0.92)";
  context.beginPath();
  context.roundRect(0, 0, canvas.width, canvas.height, 8);
  context.fill();
  context.fillStyle = "#0f172a";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(label, canvas.width / 2, canvas.height / 2 + 1);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}
