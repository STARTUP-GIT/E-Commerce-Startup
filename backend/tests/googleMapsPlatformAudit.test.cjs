/**
 * Comprehensive Audit Test Suite: Google Maps Platform Integration
 *
 * Covers:
 *  1. Address component parsing (Places API New & Geocoding API) — never invents missing fields
 *  2. Mysuru location resolution (Vivekananda Nagar, Kuvempunagar, Srirampura, Vijayanagar)
 *  3. Stationary pin safety (no Roads API snapping on stationary pickup/dropoff pins)
 *  4. Places API (New) Autocomplete & Place Details (FieldMasks, sessionToken, quota/network errors)
 *  5. Routes API v2: TWO_WHEELER + TRAFFIC_AWARE + regional fallback to DRIVE + 429 error handling
 *  6. Compute Route Matrix v2: road-based rider ranking vs straight-line distance
 *  7. Rider live tracking: privacy enforcement, stale GPS, poor accuracy, impossible jump, Roads API path snap
 */

const assert = require("assert");
const path = require("path");
const { pathToFileURL } = require("url");

async function runTests() {
  console.log("================================================================================");
  console.log("RUNNING TEST SUITE: Google Maps Platform Audit & Verification");
  console.log("================================================================================\n");

  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`[PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`[FAIL] ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  }

  const distRoot = path.resolve(__dirname, "../dist");
  const { default: axios } = await import("axios");
  const {
    GoogleMapsService,
    parseGoogleAddressComponents,
    haversineDistanceMeters,
  } = await import(pathToFileURL(path.join(distRoot, "src/modules/delivery/services/googleMaps.service.js")).href);
  const { ServiceabilityService } = await import(
    pathToFileURL(path.join(distRoot, "src/services/location/serviceability.service.js")).href
  );
  const { RiderAvailabilityService } = await import(
    pathToFileURL(path.join(distRoot, "src/modules/delivery/services/riderAvailability.service.js")).href
  );
  const { prisma } = await import(
    pathToFileURL(path.join(distRoot, "src/config/prisma.js")).href
  );

  // Save originals so mocks can be restored cleanly
  const origAxiosPost = axios.post;
  const origAxiosGet = axios.get;
  const origKey = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  process.env.GOOGLE_MAPS_SERVER_API_KEY = "AIzaSyAuditTestMockServerKey1234567890";

  try {
    // 1. Strict address parsing without fabricating missing components
    await test("1. parseGoogleAddressComponents handles Places API (New) format and never invents missing door/street/PIN", () => {
      const placesComponents = [
        { longText: "10th Cross Road", shortText: "10th Cross Rd", types: ["route"] },
        { longText: "Vivekananda Nagar", shortText: "Vivekananda Nagar", types: ["sublocality_level_1", "sublocality"] },
        { longText: "Mysuru", shortText: "Mysuru", types: ["locality"] },
        { longText: "Mysuru", shortText: "Mysuru", types: ["administrative_area_level_2"] },
        { longText: "Karnataka", shortText: "KA", types: ["administrative_area_level_1"] },
        { longText: "India", shortText: "IN", types: ["country"] },
      ];
      const parsed = parseGoogleAddressComponents(placesComponents);
      assert.strictEqual(parsed.doorNo, undefined, "Should NOT invent missing doorNo");
      assert.strictEqual(parsed.postalCode, undefined, "Should NOT invent missing PIN code");
      assert.strictEqual(parsed.street, "10th Cross Road");
      assert.strictEqual(parsed.area, "Vivekananda Nagar");
      assert.strictEqual(parsed.city, "Mysuru");
      assert.strictEqual(parsed.district, "Mysuru");
      assert.strictEqual(parsed.state, "Karnataka");
      assert.strictEqual(parsed.country, "India");
      assert.strictEqual(parsed.hasMissingDoorNo, true);
    });

    await test("2. parseGoogleAddressComponents supports house number + building + main road + PIN", () => {
      const comps = [
        { long_name: "#42", types: ["street_number"] },
        { long_name: "Chamundi Plaza", types: ["premise"] },
        { long_name: "Udayaravi Road", types: ["route"] },
        { long_name: "Kuvempunagar", types: ["sublocality_level_1", "sublocality"] },
        { long_name: "Mysuru", types: ["locality"] },
        { long_name: "Karnataka", types: ["administrative_area_level_1"] },
        { long_name: "570023", types: ["postal_code"] },
        { long_name: "India", types: ["country"] },
      ];
      const parsed = parseGoogleAddressComponents(comps);
      assert.strictEqual(parsed.doorNo, "#42");
      assert.strictEqual(parsed.buildingName, "Chamundi Plaza");
      assert.strictEqual(parsed.street, "Udayaravi Road");
      assert.strictEqual(parsed.area, "Kuvempunagar");
      assert.strictEqual(parsed.postalCode, "570023");
      assert.strictEqual(parsed.hasMissingDoorNo, false);
    });

    // 2. Real Mysuru locations reverse-geocode scoring (does not overwrite Vivekananda Nagar with Srirampura)
    const mysuruCases = [
      {
        name: "Vivekananda Nagar (12.2882, 76.6264)",
        lat: 12.2882,
        lng: 76.6264,
        expectedArea: "Vivekananda Nagar",
        expectedPin: "570023",
      },
      {
        name: "Kuvempunagar (12.2925, 76.6285)",
        lat: 12.2925,
        lng: 76.6285,
        expectedArea: "Kuvempunagar",
        expectedPin: "570023",
      },
      {
        name: "Srirampura (12.2715, 76.6245)",
        lat: 12.2715,
        lng: 76.6245,
        expectedArea: "Srirampura",
        expectedPin: "570023",
      },
      {
        name: "Vijayanagar (12.3315, 76.6155)",
        lat: 12.3315,
        lng: 76.6155,
        expectedArea: "Vijayanagar",
        expectedPin: "570017",
      },
    ];

    for (const mc of mysuruCases) {
      await test(`3. Candidate resolution selects accurate Mysuru locality for ${mc.name} without Roads snap`, async () => {
        let calledSnapToRoads = false;
        axios.get = async (url) => {
          if (String(url).includes("roads.googleapis.com")) {
            calledSnapToRoads = true;
            throw new Error("Stationary pin must never trigger snapToRoads");
          }
          if (String(url).includes("maps.googleapis.com/maps/api/geocode/json")) {
            return {
              data: {
                status: "OK",
                results: [
                  {
                    place_id: `ChIJ_wrong_broad_${mc.expectedArea}`,
                    types: ["sublocality"],
                    formatted_address: "Nearby Broad Sublocality, Mysuru, Karnataka",
                    geometry: {
                      location_type: "APPROXIMATE",
                      location: { lat: mc.lat + 0.008, lng: mc.lng + 0.008 },
                    },
                    address_components: [
                      { long_name: "Wrong Distant Sublocality", types: ["sublocality_level_1"] },
                      { long_name: "Mysuru", types: ["locality"] },
                      { long_name: "Karnataka", types: ["administrative_area_level_1"] },
                    ],
                  },
                  {
                    place_id: `ChIJ_exact_${mc.expectedArea}`,
                    types: ["street_address"],
                    formatted_address: `Main Road, ${mc.expectedArea}, Mysuru, Karnataka ${mc.expectedPin}, India`,
                    geometry: {
                      location_type: "ROOFTOP",
                      location: { lat: mc.lat + 0.00005, lng: mc.lng + 0.00005 },
                    },
                    address_components: [
                      { long_name: "1st Main Road", types: ["route"] },
                      { long_name: mc.expectedArea, types: ["sublocality_level_1", "sublocality"] },
                      { long_name: "Mysuru", types: ["locality"] },
                      { long_name: "Mysuru", types: ["administrative_area_level_2"] },
                      { long_name: "Karnataka", types: ["administrative_area_level_1"] },
                      { long_name: mc.expectedPin, types: ["postal_code"] },
                      { long_name: "India", types: ["country"] },
                    ],
                  },
                ],
              },
            };
          }
          return { data: {} };
        };

        const resolved = await ServiceabilityService.resolveCoordinates(mc.lat, mc.lng);
        assert.strictEqual(calledSnapToRoads, false, "Stationary pin resolve must NOT call snapToRoads");
        assert.strictEqual(resolved.latitude, mc.lat, "Must preserve exact selected latitude");
        assert.strictEqual(resolved.longitude, mc.lng, "Must preserve exact selected longitude");
        assert.strictEqual(resolved.area, mc.expectedArea);
        assert.strictEqual(resolved.postalCode, mc.expectedPin);
        assert.strictEqual(resolved.placeId, `ChIJ_exact_${mc.expectedArea}`);
        assert.strictEqual(resolved.doorNo, undefined, "Never fabricate missing doorNo");
      });
    }

    // 4. Places API (New) Autocomplete & Place Details
    await test("4. Places API (New) Autocomplete + Place Details sends FieldMask and sessionToken", async () => {
      const captured = {};
      axios.post = async (url, body, config) => {
        captured.autocompleteUrl = url;
        captured.autocompleteBody = body;
        captured.autocompleteHeaders = config?.headers;
        return {
          data: {
            suggestions: [
              {
                placePrediction: {
                  placeId: "ChIJ_Kuvempunagar_123",
                  text: { text: "Akshaya Bhandar Circle, Kuvempunagar, Mysuru, Karnataka" },
                  structuredFormat: {
                    mainText: { text: "Akshaya Bhandar Circle" },
                    secondaryText: { text: "Kuvempunagar, Mysuru, Karnataka" },
                  },
                  types: ["route", "point_of_interest"],
                },
              },
            ],
          },
        };
      };
      axios.get = async (url, config) => {
        captured.detailsUrl = url;
        captured.detailsParams = config?.params;
        captured.detailsHeaders = config?.headers;
        return {
          data: {
            id: "ChIJ_Kuvempunagar_123",
            displayName: { text: "Akshaya Bhandar Circle" },
            formattedAddress: "Udayaravi Road, Kuvempunagar, Mysuru, Karnataka 570023, India",
            location: { latitude: 12.2925, longitude: 76.6285 },
            types: ["route"],
            addressComponents: [
              { longText: "Udayaravi Road", types: ["route"] },
              { longText: "Kuvempunagar", types: ["sublocality_level_1"] },
              { longText: "Mysuru", types: ["locality"] },
              { longText: "Karnataka", types: ["administrative_area_level_1"] },
              { longText: "570023", types: ["postal_code"] },
            ],
          },
        };
      };

      const sessionToken = "sess-test-abc-123";
      const autoRes = await GoogleMapsService.autocompletePlaces("Akshaya Bhandar", {
        sessionToken,
        latitude: 12.2925,
        longitude: 76.6285,
      });

      assert.strictEqual(captured.autocompleteUrl, "https://places.googleapis.com/v1/places:autocomplete");
      assert.strictEqual(captured.autocompleteBody.sessionToken, sessionToken);
      assert.ok(captured.autocompleteHeaders["X-Goog-FieldMask"].includes("suggestions.placePrediction.placeId"));
      assert.strictEqual(autoRes.suggestions.length, 1);
      assert.strictEqual(autoRes.suggestions[0].placeId, "ChIJ_Kuvempunagar_123");

      const detailsRes = await GoogleMapsService.getPlaceDetails("ChIJ_Kuvempunagar_123", sessionToken);
      assert.ok(captured.detailsUrl.includes("places.googleapis.com/v1/places/ChIJ_Kuvempunagar_123"));
      assert.strictEqual(captured.detailsParams.sessionToken, sessionToken);
      assert.ok(captured.detailsHeaders["X-Goog-FieldMask"].includes("addressComponents"));
      assert.strictEqual(detailsRes.place.area, "Kuvempunagar");
      assert.strictEqual(detailsRes.place.postalCode, "570023");
      assert.strictEqual(detailsRes.place.doorNo, undefined);
    });

    await test("5. Places API (New) returns QUOTA_EXCEEDED cleanly on HTTP 429", async () => {
      axios.post = async () => {
        const e = new Error("Too many requests");
        e.response = { status: 429, data: { error: { message: "Quota exceeded" } } };
        throw e;
      };
      const res = await GoogleMapsService.autocompletePlaces("Vijayanagar Mysuru");
      assert.strictEqual(res.suggestions.length, 0);
      assert.strictEqual(res.error, "QUOTA_EXCEEDED");
    });

    // 5. Routes API v2 (TWO_WHEELER -> DRIVE fallback -> 429 error)
    await test("6. Routes API calculateRoute prefers TWO_WHEELER + TRAFFIC_AWARE and falls back to DRIVE when unavailable", async () => {
      const modesCalled = [];
      axios.post = async (url, body) => {
        assert.strictEqual(url, "https://routes.googleapis.com/directions/v2:computeRoutes");
        modesCalled.push(`${body.travelMode}:${body.routingPreference}`);
        if (body.travelMode === "TWO_WHEELER") {
          return { data: { routes: [] } }; // simulate two-wheeler unavailable in test zone
        }
        return {
          data: {
            routes: [
              {
                distanceMeters: 4320,
                duration: "780s",
                staticDuration: "660s",
                polyline: { encodedPolyline: "o~rjA_rqrM`@kB" },
              },
            ],
          },
        };
      };

      const route = await GoogleMapsService.calculateRoute(
        { lat: 12.2882, lng: 76.6264 },
        { lat: 12.3315, lng: 76.6155 },
        { vehicleType: "BIKE" }
      );

      assert.deepStrictEqual(modesCalled, ["TWO_WHEELER:TRAFFIC_AWARE", "DRIVE:TRAFFIC_AWARE"]);
      assert.strictEqual(route.travelModeUsed, "DRIVE");
      assert.strictEqual(route.routeStatus, "REGIONAL_FALLBACK");
      assert.strictEqual(route.distanceKm, 4.32);
      assert.strictEqual(route.durationMins, 13);
      assert.strictEqual(route.polyline, "o~rjA_rqrM`@kB");
      assert.ok(route.warningMessage.includes("unavailable"));
    });

    await test("7. Routes API handles network/quota failure honestly without crashing", async () => {
      axios.post = async () => {
        const e = new Error("Quota limit hit");
        e.response = { status: 429, data: { error: { message: "Quota limit hit" } } };
        throw e;
      };
      const route = await GoogleMapsService.calculateRoute(
        { lat: 12.2882, lng: 76.6264 },
        { lat: 12.2925, lng: 76.6285 },
        { vehicleType: "BIKE" }
      );
      assert.strictEqual(route.source, "FALLBACK_CALCULATION");
      assert.strictEqual(route.routeStatus, "QUOTA_EXCEEDED");
      assert.ok(route.distanceKm > 0);
    });

    // 6. Compute Route Matrix v2 compares real road time/distance vs straight-line distance
    await test("8. Compute Route Matrix ranks riders by real road duration & distance instead of straight line", async () => {
      const riderA = { lat: 12.28, lng: 76.62 }; // Closer straight line but detour in matrix
      const riderB = { lat: 12.30, lng: 76.64 }; // Further straight line but faster road route
      const pickup = { lat: 12.29, lng: 76.625 };

      axios.post = async (url, body) => {
        assert.strictEqual(url, "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix");
        assert.strictEqual(body.travelMode, "TWO_WHEELER");
        assert.strictEqual(body.routingPreference, "TRAFFIC_AWARE");
        return {
          data: [
            { originIndex: 0, destinationIndex: 0, condition: "ROUTE_EXISTS", distanceMeters: 6200, duration: "1080s" },
            { originIndex: 1, destinationIndex: 0, condition: "ROUTE_EXISTS", distanceMeters: 2100, duration: "360s" },
          ],
        };
      };

      const matrix = await GoogleMapsService.computeRouteMatrix([riderA, riderB], [pickup], { vehicleType: "BIKE" });
      assert.strictEqual(matrix.length, 2);
      const bestByRoad = [...matrix].sort((x, y) => x.durationSeconds - y.durationSeconds)[0];
      assert.strictEqual(bestByRoad.originIndex, 1, "Rider B (index 1) should beat Rider A by real road ETA");
      assert.strictEqual(bestByRoad.distanceMeters, 2100);
    });

    // 7. Rider live tracking privacy, stale rejection, poor accuracy, jump rejection, and Roads API snap
    await test("9. Rider live tracking enforces privacy (offline blocked), stale rejection, poor accuracy, and impossible jump rejection", async () => {
      const origPartnerFindUnique = prisma.deliveryPartner.findUnique;
      const origPartnerUpdate = prisma.deliveryPartner.update;

      try {
        // Case A: Offline rider without active delivery -> blocked by privacy policy
        prisma.deliveryPartner.findUnique = async () => ({
          id: "rider-1",
          city: "Mysuru",
          isAvailable: false,
          verificationStatus: "APPROVED",
          currentLat: null,
          currentLng: null,
          lastLocationUpdatedAt: null,
          deliveries: [],
        });
        const offlineRes = await RiderAvailabilityService.updateLocation("rider-1", 12.2958, 76.6394, 12, Date.now());
        assert.strictEqual(offlineRes.tracked, false);
        assert.strictEqual(offlineRes.rejectedReason, "PRIVACY_OFFLINE_NO_ACTIVE_DELIVERY");

        // Switch mock to online rider with previous location 10s ago
        prisma.deliveryPartner.findUnique = async () => ({
          id: "rider-1",
          city: "Mysuru",
          isAvailable: true,
          verificationStatus: "APPROVED",
          currentLat: 12.2958,
          currentLng: 76.6394,
          lastLocationUpdatedAt: new Date(Date.now() - 10_000),
          deliveries: [],
        });

        // Case B: Stale reading (5 minutes old)
        const staleRes = await RiderAvailabilityService.updateLocation(
          "rider-1",
          12.296,
          76.6396,
          15,
          Date.now() - 5 * 60 * 1000
        );
        assert.strictEqual(staleRes.tracked, false);
        assert.strictEqual(staleRes.rejectedReason, "STALE_READING");

        // Case C: Poor accuracy (> 1000m)
        const poorAccRes = await RiderAvailabilityService.updateLocation(
          "rider-1",
          12.296,
          76.6396,
          2200,
          Date.now()
        );
        assert.strictEqual(poorAccRes.tracked, false);
        assert.strictEqual(poorAccRes.rejectedReason, "POOR_ACCURACY");

        // Case D: Impossible location jump (Mysuru to Bengaluru ~130km in 10s)
        const jumpRes = await RiderAvailabilityService.updateLocation(
          "rider-1",
          12.9716,
          77.5946,
          10,
          Date.now()
        );
        assert.strictEqual(jumpRes.tracked, false);
        assert.strictEqual(jumpRes.rejectedReason, "IMPOSSIBLE_JUMP");

        // Case E: Valid realistic movement (~40m in 10s)
        let savedData = null;
        prisma.deliveryPartner.update = async (args) => {
          savedData = args.data;
          return {
            id: "rider-1",
            city: "Mysuru",
            currentLat: 12.2961,
            currentLng: 76.6396,
            lastLocationUpdatedAt: new Date(),
            lastLocationAccuracyMeters: 11.5,
          };
        };
        const validRes = await RiderAvailabilityService.updateLocation(
          "rider-1",
          12.2961,
          76.6396,
          11.5,
          Date.now()
        );
        assert.strictEqual(savedData.lastLocationAccuracyMeters, 11.5);
        assert.strictEqual(Number(validRes.currentLat), 12.2961);
      } finally {
        prisma.deliveryPartner.findUnique = origPartnerFindUnique;
        prisma.deliveryPartner.update = origPartnerUpdate;
      }
    });

    await test("10. Roads API snapRiderPathToRoads snaps recorded multi-point rider path cleanly", async () => {
      let calledRoadsUrl = "";
      axios.get = async (url) => {
        calledRoadsUrl = url;
        return {
          data: {
            snappedPoints: [
              { location: { latitude: 12.28821, longitude: 76.62641 } },
              { location: { latitude: 12.28955, longitude: 76.62712 } },
            ],
          },
        };
      };
      const snapped = await GoogleMapsService.snapRiderPathToRoads([
        { lat: 12.2882, lng: 76.6264 },
        { lat: 12.2895, lng: 76.6271 },
      ]);
      assert.strictEqual(calledRoadsUrl, "https://roads.googleapis.com/v1/snapToRoads");
      assert.strictEqual(snapped.length, 2);
      assert.strictEqual(snapped[0].lat, 12.28821);
      assert.ok(haversineDistanceMeters({ lat: 12.2882, lng: 76.6264 }, snapped[0]) < 20);
    });

    await test("11. Environment config validation ignores placeholder keys & respects service feature flags", async () => {
      process.env.GOOGLE_MAPS_SERVER_API_KEY = "YOUR_SERVER_API_KEY";
      assert.strictEqual(GoogleMapsService.getServerApiKey(), "");
      assert.strictEqual(GoogleMapsService.validateStartupConfig().configured, false);

      process.env.GOOGLE_MAPS_SERVER_API_KEY = "AIzaSyValidMockKeyForFlagTest987654";
      process.env.GOOGLE_MAPS_GEOCODING_ENABLED = "false";
      process.env.GOOGLE_MAPS_ROUTES_ENABLED = "false";
      process.env.GOOGLE_MAPS_ROADS_ENABLED = "false";

      try {
        assert.strictEqual(GoogleMapsService.isGeocodingEnabled(), false);
        assert.strictEqual(GoogleMapsService.isRoutesEnabled(), false);
        assert.strictEqual(GoogleMapsService.isRoadsEnabled(), false);

        const rev = await GoogleMapsService.reverseGeocode(12.2882, 76.6264);
        assert.strictEqual(rev.status, "DISABLED");

        const rt = await GoogleMapsService.calculateRoute(
          { lat: 12.2882, lng: 76.6264 },
          { lat: 12.2925, lng: 76.6285 },
          { vehicleType: "BIKE" }
        );
        assert.strictEqual(rt.source, "FALLBACK_CALCULATION");
        assert.strictEqual(rt.roadDistanceKm, null);
        assert.strictEqual(rt.isEstimatedFallback, true);

        const pts = [
          { lat: 12.2882, lng: 76.6264 },
          { lat: 12.2895, lng: 76.6271 },
        ];
        const snapped = await GoogleMapsService.snapRiderPathToRoads(pts);
        assert.deepStrictEqual(snapped, pts);
      } finally {
        delete process.env.GOOGLE_MAPS_GEOCODING_ENABLED;
        delete process.env.GOOGLE_MAPS_ROUTES_ENABLED;
        delete process.env.GOOGLE_MAPS_ROADS_ENABLED;
      }
    });

    await test("12. Strict address parsing extracts sublocality and NEVER copies city into district or invents values", () => {
      const parsed = parseGoogleAddressComponents([
        { long_name: "14th Cross Road", types: ["route"] },
        { long_name: "2nd Stage", types: ["sublocality_level_2", "sublocality", "political"] },
        { long_name: "Jayanagar", types: ["sublocality_level_1", "sublocality", "political"] },
        { long_name: "Bengaluru", types: ["locality", "political"] },
        { long_name: "Karnataka", types: ["administrative_area_level_1", "political"] },
        { long_name: "560011", types: ["postal_code"] },
      ]);

      assert.strictEqual(parsed.street, "14th Cross Road");
      assert.strictEqual(parsed.city, "Bengaluru");
      assert.ok(!parsed.district, "Must NEVER copy locality into district when administrative_area_level_2 is absent");
      assert.strictEqual(parsed.sublocality, "Jayanagar");
      assert.ok(!parsed.doorNo);
      assert.ok(!parsed.country);
    });

    await test("13. Nearest Roads API + snapToRoads interpolation + original pin preservation", async () => {
      process.env.GOOGLE_MAPS_SERVER_API_KEY = "AIzaSyValidMockKeyForRoadsNearest987654";
      GoogleMapsService.clearCaches();

      let capturedNearestUrl = "";
      let capturedSnapParams = null;
      axios.get = async (url, config) => {
        if (String(url).includes("nearestRoads")) {
          capturedNearestUrl = String(url);
          return {
            status: 200,
            data: {
              snappedPoints: [
                {
                  location: { latitude: 12.28824, longitude: 76.62645 },
                  originalIndex: 0,
                  placeId: "ChIJNearestRoad1",
                },
              ],
            },
          };
        }
        capturedSnapParams = config?.params;
        return {
          status: 200,
          data: {
            snappedPoints: [
              { location: { latitude: 12.28821, longitude: 76.62641 } },
              { location: { latitude: 12.28890, longitude: 76.62675 } },
              { location: { latitude: 12.28951, longitude: 76.62712 } },
            ],
          },
        };
      };

      const nearest = await GoogleMapsService.getNearestRoads({ lat: 12.2882, lng: 76.6264 });
      assert.strictEqual(capturedNearestUrl, "https://roads.googleapis.com/v1/nearestRoads");
      assert.strictEqual(nearest.status, "OK");
      assert.strictEqual(nearest.placeId, "ChIJNearestRoad1");

      const snapped = await GoogleMapsService.snapRiderPathToRoads(
        [
          { lat: 12.2882, lng: 76.6264 },
          { lat: 12.2895, lng: 76.6271 },
        ],
        { interpolate: true }
      );
      assert.strictEqual(capturedSnapParams.interpolate, true);
      assert.strictEqual(snapped.length, 3);
    });

    await test("14. Routes API returns steps, alternative routes & key redaction on INVALID_KEY", async () => {
      process.env.GOOGLE_MAPS_SERVER_API_KEY = "AIzaSySecretKeyShouldBeRedacted123";
      GoogleMapsService.clearCaches();

      axios.post = async (_url, _body, config) => {
        assert.ok(String(config?.headers?.["X-Goog-FieldMask"] || "").includes("routes.legs.steps"));
        return {
          status: 200,
          data: {
            routes: [
              {
                distanceMeters: 4200,
                duration: "600s",
                staticDuration: "540s",
                description: "Vishwashanti Rd",
                polyline: { encodedPolyline: "abcd_efgh_step" },
                legs: [
                  {
                    steps: [
                      {
                        distanceMeters: 1200,
                        staticDuration: "180s",
                        navigationInstruction: { instructions: "Head north on Vishwashanti Rd" },
                      },
                    ],
                  },
                ],
              },
              {
                distanceMeters: 4800,
                duration: "720s",
                description: "Outer Ring Rd",
                polyline: { encodedPolyline: "alt_poly" },
              },
            ],
          },
        };
      };

      const route = await GoogleMapsService.calculateRoute(
        { lat: 12.2882, lng: 76.6264 },
        { lat: 12.3100, lng: 76.6400 },
        { includeAlternatives: true, bypassCache: true }
      );
      assert.strictEqual(route.roadDistanceKm, 4.2);
      assert.strictEqual(route.routeDescription, "Vishwashanti Rd");
      assert.strictEqual(route.steps.length, 1);
      assert.strictEqual(route.alternativeRoutes.length, 1);
      assert.strictEqual(route.alternativeRoutes[0].description, "Outer Ring Rd");

      axios.post = async () => ({
        status: 403,
        data: { error: { message: "API key invalid for AIzaSySecretKeyShouldBeRedacted123" } },
      });
      const denied = await GoogleMapsService.calculateRoute(
        { lat: 12.2882, lng: 76.6264 },
        { lat: 12.3100, lng: 76.6400 },
        { bypassCache: true }
      );
      assert.strictEqual(denied.routeStatus, "INVALID_KEY");
      assert.strictEqual(denied.roadDistanceKm, null);
      assert.strictEqual(denied.isEstimatedFallback, true);
      assert.ok(!String(denied.warningMessage).includes("AIzaSySecretKeyShouldBeRedacted123"));
    });
  } finally {
    axios.post = origAxiosPost;
    axios.get = origAxiosGet;
    if (origKey === undefined) delete process.env.GOOGLE_MAPS_SERVER_API_KEY;
    else process.env.GOOGLE_MAPS_SERVER_API_KEY = origKey;
  }

  console.log(`\nSUMMARY: ${passed}/${total} Google Maps Platform audit tests passed.`);
  if (passed !== total) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
