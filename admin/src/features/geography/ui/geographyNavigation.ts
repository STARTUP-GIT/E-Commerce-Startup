export const geographyRoutes = {
  india: () => '/geography/india',
  states: () => '/geography/states',
  state: (stateIdOrName: string) => `/geography/states/${encodeURIComponent(stateIdOrName)}`,
  districts: () => '/geography/districts',
  district: (districtId: string) => `/geography/districts/${encodeURIComponent(districtId)}`,
  subdivision: (subdivisionId: string) => `/geography/subdivisions/${encodeURIComponent(subdivisionId)}`,
  city: (cityId: string) => `/geography/cities/${encodeURIComponent(cityId)}`,
  locality: (localityId: string) => `/geography/localities/${encodeURIComponent(localityId)}`,
  serviceArea: (serviceAreaId: string) => `/geography/service-areas/${encodeURIComponent(serviceAreaId)}`,
  polygon: (polygonId: string) => `/geography/polygons/${encodeURIComponent(polygonId)}`,
  fromSearchResult: (r: any): string => {
    const type = String(r?.entityType || '').toUpperCase();
    if (type === 'STATE') return geographyRoutes.state(r.id || r.stateName);
    if (type === 'DISTRICT') return geographyRoutes.district(r.districtId || r.id);
    if (type === 'SUBDIVISION') return geographyRoutes.subdivision(r.subdivisionId || r.id);
    if (type === 'TOWN' || type === 'CITY' || type === 'VILLAGE') return geographyRoutes.city(r.townId || r.id);
    if (type === 'LOCALITY') return geographyRoutes.locality(r.localityId || r.id);
    if (type === 'SERVICE_AREA') return geographyRoutes.serviceArea(r.serviceAreaId || r.id);
    if (type === 'POLYGON' || type === 'GEOMETRY') return geographyRoutes.polygon(r.geometryId || r.id);
    return geographyRoutes.india();
  },
};
