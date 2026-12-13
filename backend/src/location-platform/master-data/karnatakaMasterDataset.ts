/**
 * Authoritative Karnataka Geographic Master Dataset
 *
 * Hierarchy:
 *   COUNTRY (India)
 *     -> STATE (Karnataka, LGD State Code: 29)
 *       -> DISTRICT (31 Official Districts with LGD District Codes)
 *         -> SUBDIVISION / TALUK (Official LGD Sub-Districts / Taluks)
 *           -> CITY / TOWN / VILLAGE (Settlements with settlementType)
 *             -> LOCALITY / NEIGHBOURHOOD (Urban localities & PIN codes)
 *
 * Sources:
 *   - Local Government Directory (LGD), Ministry of Panchayati Raj, Govt. of India (https://lgdirectory.gov.in)
 *   - District Administration Portals (https://mysore.nic.in, https://bagalkot.nic.in, https://bangalorerural.nic.in)
 *   - India Post PIN Directory & Urban Local Body Ward Lists (MCC 65-ward list, etc.)
 *
 * Strictly separates geographic existence from delivery serviceability:
 * importing master records NEVER activates delivery or generates fake polygons.
 */

export interface MasterSubdivisionRecord {
  name: string;
  lgdCode?: string | null;
  source: string;
  sourceUrl: string;
}

export interface MasterTownRecord {
  name: string;
  subdivision: string;
  settlementType: 'CITY' | 'TOWN' | 'VILLAGE';
  lgdCode?: string | null;
  source: string;
  sourceUrl: string;
}

export interface MasterLocalityRecord {
  name: string;
  town: string;
  subdivision: string;
  postalCodes: string[];
  aliases?: string[];
  externalGeoId?: string | null; // Ward/LGD/Postal ref when verified, else null (surfaced in import report)
  source: string;
  sourceUrl: string;
  verificationStatus: 'MASTER_IMPORTED' | 'NEEDS_REVIEW';
}

export interface MasterDistrictDataset {
  name: string;
  displayName?: string;
  lgdCode: string | null;
  source: string;
  sourceUrl: string;
  subdivisions: MasterSubdivisionRecord[];
  towns: MasterTownRecord[];
  localities: MasterLocalityRecord[];
}

const LGD_SOURCE = 'Local Government Directory (LGD), Govt. of India';
const LGD_URL = 'https://lgdirectory.gov.in';
const MYSURU_NIC = 'District Administration Mysuru & MCC Ward Directory';
const MYSURU_URL = 'https://mysore.nic.in';
const BAGALKOTE_NIC = 'District Administration Bagalkote & India Post';
const BAGALKOTE_URL = 'https://bagalkot.nic.in';
const INDIA_POST_SRC = 'India Post PIN Directory & State ULB Records';
const INDIA_POST_URL = 'https://www.indiapost.gov.in';

function subs(names: string[], source = LGD_SOURCE, sourceUrl = LGD_URL): MasterSubdivisionRecord[] {
  return names.map((name) => ({ name, lgdCode: null, source, sourceUrl }));
}

function townsForSubs(
  items: Array<[string, string, 'CITY' | 'TOWN' | 'VILLAGE']>,
  source = LGD_SOURCE,
  sourceUrl = LGD_URL
): MasterTownRecord[] {
  return items.map(([name, subdivision, settlementType]) => ({
    name,
    subdivision,
    settlementType,
    lgdCode: null,
    source,
    sourceUrl,
  }));
}

export const KARNATAKA_MASTER_DATASET_VERSION = '2026.12-ka-lgd-31d';

export const KARNATAKA_DISTRICTS_MASTER: MasterDistrictDataset[] = [
  {
    name: 'Mysuru',
    lgdCode: '545',
    source: LGD_SOURCE,
    sourceUrl: MYSURU_URL,
    subdivisions: subs([
      'Mysuru',
      'Hunsur',
      'Heggadadevankote',
      'Nanjangud',
      'T. Narasipura',
      'Piriyapatna',
      'Krishnarajanagara',
      'Saligrama',
      'Saraguru',
    ], MYSURU_NIC, MYSURU_URL),
    towns: townsForSubs([
      ['Mysuru', 'Mysuru', 'CITY'],
      ['Hootagalli', 'Mysuru', 'TOWN'],
      ['Bogadi', 'Mysuru', 'TOWN'],
      ['Srirampura', 'Mysuru', 'TOWN'],
      ['Nanjangud', 'Nanjangud', 'TOWN'],
      ['Hunsur', 'Hunsur', 'TOWN'],
      ['Bilikere', 'Hunsur', 'VILLAGE'],
      ['T. Narasipura', 'T. Narasipura', 'TOWN'],
      ['Bannur', 'T. Narasipura', 'TOWN'],
      ['Sosale', 'T. Narasipura', 'VILLAGE'],
      ['Krishnarajanagara', 'Krishnarajanagara', 'TOWN'],
      ['Bherya', 'Krishnarajanagara', 'VILLAGE'],
      ['Saligrama', 'Saligrama', 'TOWN'],
      ['Piriyapatna', 'Piriyapatna', 'TOWN'],
      ['Bettadapura', 'Piriyapatna', 'VILLAGE'],
      ['Heggadadevankote', 'Heggadadevankote', 'TOWN'],
      ['Saraguru', 'Saraguru', 'TOWN'],
    ], MYSURU_NIC, MYSURU_URL),
    localities: [
      { name: 'Vivekananda Nagar', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570023'], aliases: ['Vivekanandanagar', 'Vivekananda Nagara'], externalGeoId: 'IND-KA-MYS-PIN570023-VN', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Kuvempunagar', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570023'], aliases: ['Kuvempu Nagar', 'Kuvempu Nagara'], externalGeoId: 'IND-KA-MYS-MCC-W47', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Kuvempunagar M Block', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570023'], aliases: ['Kuvempu Nagar M Block'], externalGeoId: 'IND-KA-MYS-MCC-W57', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Vijayanagar 1st Stage', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570017'], aliases: ['Vijayanagar', 'Vijayanagara 1st Stage'], externalGeoId: 'IND-KA-MYS-MCC-W20', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Vijayanagar 2nd Stage', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570017'], externalGeoId: 'IND-KA-MYS-MCC-W20B', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Vijayanagar 3rd Stage', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570017'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Vijayanagar 4th Stage', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570018'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Hebbal', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570016'], aliases: ['Hebbalu'], externalGeoId: 'IND-KA-MYS-MCC-W01', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Hebbal Industrial Area', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570016'], externalGeoId: 'IND-KA-MYS-MCC-W04', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Bogadi', town: 'Bogadi', subdivision: 'Mysuru', postalCodes: ['570026'], aliases: ['Bhogadi'], externalGeoId: 'IND-KA-MYS-PIN570026', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Roopa Nagar', town: 'Bogadi', subdivision: 'Mysuru', postalCodes: ['570026'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'JP Nagar', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570008'], aliases: ['J.P. Nagara', 'Jayaprakash Nagar'], externalGeoId: 'IND-KA-MYS-MCC-W63', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Gokulam', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570002'], aliases: ['Gokulam 1st Stage', 'Gokulam 2nd Stage', 'Gokulam 3rd Stage'], externalGeoId: 'IND-KA-MYS-MCC-W06', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Jayalakshmipuram', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570012'], externalGeoId: 'IND-KA-MYS-PIN570012', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Saraswathipuram', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570009'], externalGeoId: 'IND-KA-MYS-PIN570009', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'TK Layout', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570009'], aliases: ['T.K. Layout'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Bannimantap', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570015'], aliases: ['Bannimantapa'], externalGeoId: 'IND-KA-MYS-PIN570015', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Ramakrishnanagar', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570022'], externalGeoId: 'IND-KA-MYS-PIN570022', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Dattagalli', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570022'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Vidyaranyapuram', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570008'], externalGeoId: 'IND-KA-MYS-PIN570008', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Siddartha Layout', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570011'], aliases: ['Siddhartha Nagar'], externalGeoId: 'IND-KA-MYS-PIN570011', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Alanahalli', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570028'], externalGeoId: 'IND-KA-MYS-PIN570028', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Yadavagiri', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570020'], externalGeoId: 'IND-KA-MYS-PIN570020', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Chamundipuram', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570004'], externalGeoId: 'IND-KA-MYS-PIN570004', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Nazarbad', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570010'], externalGeoId: 'IND-KA-MYS-PIN570010', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Metagalli', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570016'], externalGeoId: 'IND-KA-MYS-PIN570016', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Kalyanagiri', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570019'], externalGeoId: 'IND-KA-MYS-PIN570019', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Udayagiri', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570019'], externalGeoId: 'IND-KA-MYS-PIN570019B', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Rajiv Nagar', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570019'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Vontikoppal', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570002'], externalGeoId: 'IND-KA-MYS-PIN570002V', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Devaraja Mohalla', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570001'], externalGeoId: 'IND-KA-MYS-PIN570001D', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Lashkar Mohalla', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570001'], externalGeoId: 'IND-KA-MYS-PIN570001L', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Mandi Mohalla', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570001'], externalGeoId: 'IND-KA-MYS-PIN570001M', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Agrahara', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570004'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Kesare', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570007'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Jayanagar', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570014'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Paduvarahalli', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570012'], aliases: ['Vinayakanagara'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Hinkal', town: 'Mysuru', subdivision: 'Mysuru', postalCodes: ['570017'], externalGeoId: 'IND-KA-MYS-PIN570017H', source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Srirampura 2nd Stage', town: 'Srirampura', subdivision: 'Mysuru', postalCodes: ['570023'], aliases: ['Srirampura', 'Sriramapura'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Hootagalli Industrial Area', town: 'Hootagalli', subdivision: 'Mysuru', postalCodes: ['570018'], externalGeoId: null, source: MYSURU_NIC, sourceUrl: MYSURU_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Nanjangud Town Center', town: 'Nanjangud', subdivision: 'Nanjangud', postalCodes: ['571301'], externalGeoId: 'IND-KA-MYS-PIN571301', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Hunsur Town', town: 'Hunsur', subdivision: 'Hunsur', postalCodes: ['571105'], externalGeoId: 'IND-KA-MYS-PIN571105', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Bagalkote',
    displayName: 'Bagalkote',
    lgdCode: '524',
    source: LGD_SOURCE,
    sourceUrl: BAGALKOTE_URL,
    subdivisions: subs([
      'Bagalkote',
      'Badami',
      'Bilagi',
      'Guledgudda',
      'Hunagunda',
      'Ilkal',
      'Jamkhandi',
      'Mudhol',
      'Rabkavi Banhatti',
      'Terdal',
    ], BAGALKOTE_NIC, BAGALKOTE_URL),
    towns: townsForSubs([
      ['Bagalkote', 'Bagalkote', 'CITY'],
      ['Badami', 'Badami', 'TOWN'],
      ['Kerur', 'Badami', 'TOWN'],
      ['Bilagi', 'Bilagi', 'TOWN'],
      ['Galagali', 'Bilagi', 'VILLAGE'],
      ['Guledgudda', 'Guledgudda', 'TOWN'],
      ['Hunagunda', 'Hunagunda', 'TOWN'],
      ['Amingad', 'Hunagunda', 'TOWN'],
      ['Aihole', 'Hunagunda', 'VILLAGE'],
      ['Ilkal', 'Ilkal', 'CITY'],
      ['Jamkhandi', 'Jamkhandi', 'CITY'],
      ['Savalagi', 'Jamkhandi', 'VILLAGE'],
      ['Mudhol', 'Mudhol', 'TOWN'],
      ['Lokapur', 'Mudhol', 'TOWN'],
      ['Rabkavi Banhatti', 'Rabkavi Banhatti', 'CITY'],
      ['Terdal', 'Terdal', 'TOWN'],
    ], BAGALKOTE_NIC, BAGALKOTE_URL),
    localities: [
      { name: 'Bagalkot Old Town', town: 'Bagalkote', subdivision: 'Bagalkote', postalCodes: ['587101'], aliases: ['Bagalkote H.O'], externalGeoId: 'IND-KA-BGK-587101', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Navanagar', town: 'Bagalkote', subdivision: 'Bagalkote', postalCodes: ['587103'], externalGeoId: 'IND-KA-BGK-587103', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Vidyagiri', town: 'Bagalkote', subdivision: 'Bagalkote', postalCodes: ['587102'], externalGeoId: 'IND-KA-BGK-587102', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Gaddankeri', town: 'Bagalkote', subdivision: 'Bagalkote', postalCodes: ['587102'], aliases: ['Gaddankeri Cross'], externalGeoId: null, source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Simikeri', town: 'Bagalkote', subdivision: 'Bagalkote', postalCodes: ['587104'], externalGeoId: 'IND-KA-BGK-587104', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Muchakhandi', town: 'Bagalkote', subdivision: 'Bagalkote', postalCodes: ['587111'], externalGeoId: null, source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'NEEDS_REVIEW' },
      { name: 'Badami Town', town: 'Badami', subdivision: 'Badami', postalCodes: ['587201'], externalGeoId: 'IND-KA-BGK-587201', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Kerur Town', town: 'Kerur', subdivision: 'Badami', postalCodes: ['587206'], externalGeoId: 'IND-KA-BGK-587206', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Bilagi Town', town: 'Bilagi', subdivision: 'Bilagi', postalCodes: ['587116'], aliases: ['Bilgi'], externalGeoId: 'IND-KA-BGK-587116', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Guledgudda Town', town: 'Guledgudda', subdivision: 'Guledgudda', postalCodes: ['587203'], aliases: ['Guledgudd'], externalGeoId: 'IND-KA-BGK-587203', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Hunagunda Town', town: 'Hunagunda', subdivision: 'Hunagunda', postalCodes: ['587118'], aliases: ['Hungund'], externalGeoId: 'IND-KA-BGK-587118', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Ilkal Town', town: 'Ilkal', subdivision: 'Ilkal', postalCodes: ['587125'], externalGeoId: 'IND-KA-BGK-587125', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Jamkhandi Town', town: 'Jamkhandi', subdivision: 'Jamkhandi', postalCodes: ['587301'], externalGeoId: 'IND-KA-BGK-587301', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Mudhol Town', town: 'Mudhol', subdivision: 'Mudhol', postalCodes: ['587313'], externalGeoId: 'IND-KA-BGK-587313', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Lokapur Town', town: 'Lokapur', subdivision: 'Mudhol', postalCodes: ['587122'], externalGeoId: 'IND-KA-BGK-587122', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Banahatti', town: 'Rabkavi Banhatti', subdivision: 'Rabkavi Banhatti', postalCodes: ['587311'], externalGeoId: 'IND-KA-BGK-587311', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Rabkavi', town: 'Rabkavi Banhatti', subdivision: 'Rabkavi Banhatti', postalCodes: ['587314'], externalGeoId: 'IND-KA-BGK-587314', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Terdal Town', town: 'Terdal', subdivision: 'Terdal', postalCodes: ['587315'], externalGeoId: 'IND-KA-BGK-587315', source: BAGALKOTE_NIC, sourceUrl: BAGALKOTE_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Bengaluru Urban',
    lgdCode: '525',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Bengaluru North', 'Bengaluru South', 'Bengaluru East', 'Yelahanka', 'Anekal']),
    towns: townsForSubs([
      ['Bengaluru', 'Bengaluru South', 'CITY'],
      ['Yelahanka', 'Yelahanka', 'TOWN'],
      ['Kengeri', 'Bengaluru South', 'TOWN'],
      ['Krishnarajapuram', 'Bengaluru East', 'TOWN'],
      ['Anekal', 'Anekal', 'TOWN'],
      ['Chandapura', 'Anekal', 'TOWN'],
    ]),
    localities: [
      { name: 'Koramangala', town: 'Bengaluru', subdivision: 'Bengaluru South', postalCodes: ['560034', '560095'], externalGeoId: 'IND-KA-BLR-560034', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Indiranagar', town: 'Bengaluru', subdivision: 'Bengaluru East', postalCodes: ['560038'], externalGeoId: 'IND-KA-BLR-560038', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'HSR Layout', town: 'Bengaluru', subdivision: 'Bengaluru South', postalCodes: ['560102'], externalGeoId: 'IND-KA-BLR-560102', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Whitefield', town: 'Bengaluru', subdivision: 'Bengaluru East', postalCodes: ['560066'], externalGeoId: 'IND-KA-BLR-560066', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Electronic City', town: 'Bengaluru', subdivision: 'Anekal', postalCodes: ['560100'], externalGeoId: 'IND-KA-BLR-560100', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Jayanagar', town: 'Bengaluru', subdivision: 'Bengaluru South', postalCodes: ['560011'], externalGeoId: 'IND-KA-BLR-560011', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Malleshwaram', town: 'Bengaluru', subdivision: 'Bengaluru North', postalCodes: ['560003'], externalGeoId: 'IND-KA-BLR-560003', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Yelahanka New Town', town: 'Yelahanka', subdivision: 'Yelahanka', postalCodes: ['560064'], externalGeoId: 'IND-KA-BLR-560064', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Hebbal', town: 'Bengaluru', subdivision: 'Bengaluru North', postalCodes: ['560024'], externalGeoId: 'IND-KA-BLR-560024', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'JP Nagar', town: 'Bengaluru', subdivision: 'Bengaluru South', postalCodes: ['560078'], externalGeoId: 'IND-KA-BLR-560078', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Bengaluru Rural',
    lgdCode: '526',
    source: LGD_SOURCE,
    sourceUrl: 'https://bangalorerural.nic.in',
    subdivisions: subs(['Devanahalli', 'Doddaballapura', 'Hosakote', 'Nelamangala'], 'District Administration Bengaluru Rural', 'https://bangalorerural.nic.in'),
    towns: townsForSubs([
      ['Devanahalli', 'Devanahalli', 'TOWN'],
      ['Doddaballapura', 'Doddaballapura', 'TOWN'],
      ['Hosakote', 'Hosakote', 'TOWN'],
      ['Nelamangala', 'Nelamangala', 'TOWN'],
    ]),
    localities: [
      { name: 'Devanahalli Town', town: 'Devanahalli', subdivision: 'Devanahalli', postalCodes: ['562110'], externalGeoId: 'IND-KA-BLR-562110', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Doddaballapura Town', town: 'Doddaballapura', subdivision: 'Doddaballapura', postalCodes: ['561203'], externalGeoId: 'IND-KA-BLR-561203', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Hosakote Town', town: 'Hosakote', subdivision: 'Hosakote', postalCodes: ['562114'], externalGeoId: 'IND-KA-BLR-562114', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Nelamangala Town', town: 'Nelamangala', subdivision: 'Nelamangala', postalCodes: ['562123'], externalGeoId: 'IND-KA-BLR-562123', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Ballari',
    lgdCode: '528',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Ballari', 'Kampli', 'Kurugodu', 'Sanduru', 'Siruguppa']),
    towns: townsForSubs([
      ['Ballari', 'Ballari', 'CITY'],
      ['Kampli', 'Kampli', 'TOWN'],
      ['Kurugodu', 'Kurugodu', 'TOWN'],
      ['Sanduru', 'Sanduru', 'TOWN'],
      ['Siruguppa', 'Siruguppa', 'TOWN'],
    ]),
    localities: [
      { name: 'Ballari City', town: 'Ballari', subdivision: 'Ballari', postalCodes: ['583101'], externalGeoId: 'IND-KA-BLY-583101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Cantonment', town: 'Ballari', subdivision: 'Ballari', postalCodes: ['583104'], externalGeoId: 'IND-KA-BLY-583104', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Belagavi',
    lgdCode: '527',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Athani', 'Bailhongal', 'Belagavi', 'Chikkodi', 'Gokak', 'Hukkeri', 'Kagawad', 'Khanapura', 'Kitturu', 'Mudalagi', 'Nippani', 'Rayabag', 'Ramadurga', 'Savadatti', 'Yargatti']),
    towns: townsForSubs([
      ['Belagavi', 'Belagavi', 'CITY'],
      ['Gokak', 'Gokak', 'TOWN'],
      ['Chikkodi', 'Chikkodi', 'TOWN'],
      ['Nippani', 'Nippani', 'TOWN'],
      ['Bailhongal', 'Bailhongal', 'TOWN'],
      ['Athani', 'Athani', 'TOWN'],
      ['Savadatti', 'Savadatti', 'TOWN'],
    ]),
    localities: [
      { name: 'Tilakwadi', town: 'Belagavi', subdivision: 'Belagavi', postalCodes: ['590006'], externalGeoId: 'IND-KA-BGM-590006', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Sadashiv Nagar', town: 'Belagavi', subdivision: 'Belagavi', postalCodes: ['590001'], externalGeoId: 'IND-KA-BGM-590001', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Bidar',
    lgdCode: '529',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Aurad', 'Basavakalyan', 'Bhalki', 'Bidar', 'Chitgoppa', 'Hulsoor', 'Humnabad', 'Kamalnagar']),
    towns: townsForSubs([
      ['Bidar', 'Bidar', 'CITY'],
      ['Basavakalyan', 'Basavakalyan', 'TOWN'],
      ['Bhalki', 'Bhalki', 'TOWN'],
      ['Humnabad', 'Humnabad', 'TOWN'],
      ['Aurad', 'Aurad', 'TOWN'],
    ]),
    localities: [
      { name: 'Bidar City', town: 'Bidar', subdivision: 'Bidar', postalCodes: ['585401'], externalGeoId: 'IND-KA-BDR-585401', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Chamarajanagar',
    lgdCode: '531',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Chamarajanagar', 'Gundlupet', 'Hanur', 'Kollegal', 'Yelandur']),
    towns: townsForSubs([
      ['Chamarajanagar', 'Chamarajanagar', 'TOWN'],
      ['Kollegal', 'Kollegal', 'TOWN'],
      ['Gundlupet', 'Gundlupet', 'TOWN'],
      ['Hanur', 'Hanur', 'TOWN'],
      ['Yelandur', 'Yelandur', 'TOWN'],
    ]),
    localities: [
      { name: 'Chamarajanagar Town', town: 'Chamarajanagar', subdivision: 'Chamarajanagar', postalCodes: ['571313'], externalGeoId: 'IND-KA-CNR-571313', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Chikkaballapur',
    lgdCode: '630',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Bagepalli', 'Chelur', 'Chikkaballapur', 'Chintamani', 'Gauribidanur', 'Gudibanda', 'Manchenahalli', 'Sidlaghatta']),
    towns: townsForSubs([
      ['Chikkaballapur', 'Chikkaballapur', 'TOWN'],
      ['Chintamani', 'Chintamani', 'TOWN'],
      ['Gauribidanur', 'Gauribidanur', 'TOWN'],
      ['Sidlaghatta', 'Sidlaghatta', 'TOWN'],
      ['Bagepalli', 'Bagepalli', 'TOWN'],
    ]),
    localities: [
      { name: 'Chikkaballapur Town', town: 'Chikkaballapur', subdivision: 'Chikkaballapur', postalCodes: ['562101'], externalGeoId: 'IND-KA-CKB-562101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Chikkamagaluru',
    lgdCode: '532',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Ajjampura', 'Chikkamagaluru', 'Kadur', 'Kalasa', 'Koppa', 'Mudigere', 'Narasimharajapura', 'Sringeri', 'Tarikere']),
    towns: townsForSubs([
      ['Chikkamagaluru', 'Chikkamagaluru', 'CITY'],
      ['Kadur', 'Kadur', 'TOWN'],
      ['Tarikere', 'Tarikere', 'TOWN'],
      ['Mudigere', 'Mudigere', 'TOWN'],
      ['Sringeri', 'Sringeri', 'TOWN'],
      ['Koppa', 'Koppa', 'TOWN'],
    ]),
    localities: [
      { name: 'Chikkamagaluru City', town: 'Chikkamagaluru', subdivision: 'Chikkamagaluru', postalCodes: ['577101'], externalGeoId: 'IND-KA-CKM-577101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Chitradurga',
    lgdCode: '533',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Challakere', 'Chitradurga', 'Hiriyur', 'Holalkere', 'Hosdurga', 'Molakalmuru']),
    towns: townsForSubs([
      ['Chitradurga', 'Chitradurga', 'CITY'],
      ['Challakere', 'Challakere', 'TOWN'],
      ['Hiriyur', 'Hiriyur', 'TOWN'],
      ['Hosdurga', 'Hosdurga', 'TOWN'],
      ['Holalkere', 'Holalkere', 'TOWN'],
    ]),
    localities: [
      { name: 'Chitradurga City', town: 'Chitradurga', subdivision: 'Chitradurga', postalCodes: ['577501'], externalGeoId: 'IND-KA-CTD-577501', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Dakshina Kannada',
    lgdCode: '534',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Bantwal', 'Belthangady', 'Kadaba', 'Mangaluru', 'Moodabidri', 'Mulki', 'Puttur', 'Sullia', 'Ullal']),
    towns: townsForSubs([
      ['Mangaluru', 'Mangaluru', 'CITY'],
      ['Bantwal', 'Bantwal', 'TOWN'],
      ['Puttur', 'Puttur', 'TOWN'],
      ['Belthangady', 'Belthangady', 'TOWN'],
      ['Sullia', 'Sullia', 'TOWN'],
      ['Moodabidri', 'Moodabidri', 'TOWN'],
      ['Ullal', 'Ullal', 'TOWN'],
      ['Mulki', 'Mulki', 'TOWN'],
    ]),
    localities: [
      { name: 'Hampankatta', town: 'Mangaluru', subdivision: 'Mangaluru', postalCodes: ['575001'], externalGeoId: 'IND-KA-DKD-575001', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Kadri', town: 'Mangaluru', subdivision: 'Mangaluru', postalCodes: ['575002'], externalGeoId: 'IND-KA-DKD-575002', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Bejai', town: 'Mangaluru', subdivision: 'Mangaluru', postalCodes: ['575004'], externalGeoId: 'IND-KA-DKD-575004', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Surathkal', town: 'Mangaluru', subdivision: 'Mangaluru', postalCodes: ['575014'], externalGeoId: 'IND-KA-DKD-575014', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Panambur', town: 'Mangaluru', subdivision: 'Mangaluru', postalCodes: ['575010'], externalGeoId: 'IND-KA-DKD-575010', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Davanagere',
    lgdCode: '535',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Channagiri', 'Davanagere', 'Harihar', 'Honnali', 'Jagalur', 'Nyamati']),
    towns: townsForSubs([
      ['Davanagere', 'Davanagere', 'CITY'],
      ['Harihar', 'Harihar', 'TOWN'],
      ['Channagiri', 'Channagiri', 'TOWN'],
      ['Honnali', 'Honnali', 'TOWN'],
    ]),
    localities: [
      { name: 'Davanagere City', town: 'Davanagere', subdivision: 'Davanagere', postalCodes: ['577001'], externalGeoId: 'IND-KA-DVG-577001', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Vidyanagar Davanagere', town: 'Davanagere', subdivision: 'Davanagere', postalCodes: ['577005'], externalGeoId: 'IND-KA-DVG-577005', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Dharwad',
    lgdCode: '536',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Alnavar', 'Annigeri', 'Dharwad', 'Hubballi', 'Kalghatgi', 'Kundgol', 'Navalgund']),
    towns: townsForSubs([
      ['Hubballi', 'Hubballi', 'CITY'],
      ['Dharwad', 'Dharwad', 'CITY'],
      ['Kalghatgi', 'Kalghatgi', 'TOWN'],
      ['Kundgol', 'Kundgol', 'TOWN'],
      ['Navalgund', 'Navalgund', 'TOWN'],
    ]),
    localities: [
      { name: 'Hubballi City', town: 'Hubballi', subdivision: 'Hubballi', postalCodes: ['580020'], externalGeoId: 'IND-KA-DWD-580020', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Vidyanagar Hubballi', town: 'Hubballi', subdivision: 'Hubballi', postalCodes: ['580021'], externalGeoId: 'IND-KA-DWD-580021', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Dharwad City', town: 'Dharwad', subdivision: 'Dharwad', postalCodes: ['580001'], externalGeoId: 'IND-KA-DWD-580001', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Gadag',
    lgdCode: '537',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Gadag', 'Gajendragad', 'Lakshmeshwar', 'Mundargi', 'Nargund', 'Ron', 'Shirhatti']),
    towns: townsForSubs([
      ['Gadag-Betageri', 'Gadag', 'CITY'],
      ['Gajendragad', 'Gajendragad', 'TOWN'],
      ['Lakshmeshwar', 'Lakshmeshwar', 'TOWN'],
      ['Nargund', 'Nargund', 'TOWN'],
      ['Ron', 'Ron', 'TOWN'],
    ]),
    localities: [
      { name: 'Gadag City', town: 'Gadag-Betageri', subdivision: 'Gadag', postalCodes: ['582101'], externalGeoId: 'IND-KA-GDG-582101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Hassan',
    lgdCode: '539',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Alur', 'Arkalgud', 'Arsikere', 'Belur', 'Channarayapatna', 'Hassan', 'Holenarasipura', 'Sakleshpur']),
    towns: townsForSubs([
      ['Hassan', 'Hassan', 'CITY'],
      ['Arsikere', 'Arsikere', 'TOWN'],
      ['Channarayapatna', 'Channarayapatna', 'TOWN'],
      ['Sakleshpur', 'Sakleshpur', 'TOWN'],
      ['Belur', 'Belur', 'TOWN'],
      ['Holenarasipura', 'Holenarasipura', 'TOWN'],
    ]),
    localities: [
      { name: 'Hassan City', town: 'Hassan', subdivision: 'Hassan', postalCodes: ['573201'], externalGeoId: 'IND-KA-HSN-573201', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Haveri',
    lgdCode: '540',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Byadgi', 'Hangal', 'Haveri', 'Hirekerur', 'Ranebennur', 'Rattihalli', 'Savanur', 'Shiggaon']),
    towns: townsForSubs([
      ['Haveri', 'Haveri', 'TOWN'],
      ['Ranebennur', 'Ranebennur', 'CITY'],
      ['Byadgi', 'Byadgi', 'TOWN'],
      ['Savanur', 'Savanur', 'TOWN'],
    ]),
    localities: [
      { name: 'Haveri Town', town: 'Haveri', subdivision: 'Haveri', postalCodes: ['581110'], externalGeoId: 'IND-KA-HVR-581110', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Ranebennur City', town: 'Ranebennur', subdivision: 'Ranebennur', postalCodes: ['581115'], externalGeoId: 'IND-KA-HVR-581115', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Kalaburagi',
    lgdCode: '538',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Afzalpur', 'Aland', 'Chincholi', 'Chitapur', 'Jevargi', 'Kalaburagi', 'Kalgi', 'Kamalapur', 'Sedam', 'Shahabad', 'Yedrami']),
    towns: townsForSubs([
      ['Kalaburagi', 'Kalaburagi', 'CITY'],
      ['Sedam', 'Sedam', 'TOWN'],
      ['Shahabad', 'Shahabad', 'TOWN'],
      ['Aland', 'Aland', 'TOWN'],
      ['Chitapur', 'Chitapur', 'TOWN'],
    ]),
    localities: [
      { name: 'Kalaburagi City', town: 'Kalaburagi', subdivision: 'Kalaburagi', postalCodes: ['585101'], externalGeoId: 'IND-KA-KLB-585101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Super Market', town: 'Kalaburagi', subdivision: 'Kalaburagi', postalCodes: ['585101'], externalGeoId: null, source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'NEEDS_REVIEW' },
    ],
  },

  {
    name: 'Kodagu',
    lgdCode: '541',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Kushalanagar', 'Madikeri', 'Ponnampet', 'Somwarpet', 'Virajpet']),
    towns: townsForSubs([
      ['Madikeri', 'Madikeri', 'TOWN'],
      ['Kushalanagar', 'Kushalanagar', 'TOWN'],
      ['Virajpet', 'Virajpet', 'TOWN'],
      ['Somwarpet', 'Somwarpet', 'TOWN'],
    ]),
    localities: [
      { name: 'Madikeri Town', town: 'Madikeri', subdivision: 'Madikeri', postalCodes: ['571201'], externalGeoId: 'IND-KA-KDG-571201', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Kolar',
    lgdCode: '542',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Bangarapet', 'Kolar', 'Kolar Gold Fields', 'Malur', 'Mulbagal', 'Srinivaspur']),
    towns: townsForSubs([
      ['Kolar', 'Kolar', 'CITY'],
      ['Kolar Gold Fields', 'Kolar Gold Fields', 'CITY'],
      ['Bangarapet', 'Bangarapet', 'TOWN'],
      ['Malur', 'Malur', 'TOWN'],
      ['Mulbagal', 'Mulbagal', 'TOWN'],
    ]),
    localities: [
      { name: 'Kolar City', town: 'Kolar', subdivision: 'Kolar', postalCodes: ['563101'], externalGeoId: 'IND-KA-KLR-563101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Koppal',
    lgdCode: '543',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Gangavathi', 'Kanakagiri', 'Karatagi', 'Koppal', 'Kuknur', 'Kushtagi', 'Yelburga']),
    towns: townsForSubs([
      ['Koppal', 'Koppal', 'TOWN'],
      ['Gangavathi', 'Gangavathi', 'CITY'],
      ['Kushtagi', 'Kushtagi', 'TOWN'],
    ]),
    localities: [
      { name: 'Koppal Town', town: 'Koppal', subdivision: 'Koppal', postalCodes: ['583231'], externalGeoId: 'IND-KA-KPL-583231', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Gangavathi City', town: 'Gangavathi', subdivision: 'Gangavathi', postalCodes: ['583227'], externalGeoId: 'IND-KA-KPL-583227', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Mandya',
    lgdCode: '544',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Krishnarajpet', 'Maddur', 'Malavalli', 'Mandya', 'Nagamangala', 'Pandavapura', 'Srirangapatna']),
    towns: townsForSubs([
      ['Mandya', 'Mandya', 'CITY'],
      ['Srirangapatna', 'Srirangapatna', 'TOWN'],
      ['Maddur', 'Maddur', 'TOWN'],
      ['Malavalli', 'Malavalli', 'TOWN'],
      ['Pandavapura', 'Pandavapura', 'TOWN'],
      ['Nagamangala', 'Nagamangala', 'TOWN'],
      ['Krishnarajpet', 'Krishnarajpet', 'TOWN'],
    ]),
    localities: [
      { name: 'Mandya City', town: 'Mandya', subdivision: 'Mandya', postalCodes: ['571401'], externalGeoId: 'IND-KA-MDY-571401', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'VV Nagar', town: 'Mandya', subdivision: 'Mandya', postalCodes: ['571401'], externalGeoId: null, source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'NEEDS_REVIEW' },
    ],
  },

  {
    name: 'Raichur',
    lgdCode: '546',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Devadurga', 'Lingsugur', 'Manvi', 'Maski', 'Raichur', 'Sindhanur', 'Sirwar']),
    towns: townsForSubs([
      ['Raichur', 'Raichur', 'CITY'],
      ['Sindhanur', 'Sindhanur', 'TOWN'],
      ['Manvi', 'Manvi', 'TOWN'],
      ['Lingsugur', 'Lingsugur', 'TOWN'],
    ]),
    localities: [
      { name: 'Raichur City', town: 'Raichur', subdivision: 'Raichur', postalCodes: ['584101'], externalGeoId: 'IND-KA-RCR-584101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Ramanagara',
    lgdCode: '547',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Channapatna', 'Harohalli', 'Kanakapura', 'Magadi', 'Ramanagara']),
    towns: townsForSubs([
      ['Ramanagara', 'Ramanagara', 'TOWN'],
      ['Channapatna', 'Channapatna', 'TOWN'],
      ['Kanakapura', 'Kanakapura', 'TOWN'],
      ['Magadi', 'Magadi', 'TOWN'],
    ]),
    localities: [
      { name: 'Ramanagara Town', town: 'Ramanagara', subdivision: 'Ramanagara', postalCodes: ['562159'], externalGeoId: 'IND-KA-RMN-562159', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Channapatna Town', town: 'Channapatna', subdivision: 'Channapatna', postalCodes: ['562160'], externalGeoId: 'IND-KA-RMN-562160', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Shivamogga',
    lgdCode: '548',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Bhadravati', 'Hosanagara', 'Sagar', 'Shikaripura', 'Shivamogga', 'Soraba', 'Tirthahalli']),
    towns: townsForSubs([
      ['Shivamogga', 'Shivamogga', 'CITY'],
      ['Bhadravati', 'Bhadravati', 'CITY'],
      ['Sagar', 'Sagar', 'TOWN'],
      ['Shikaripura', 'Shikaripura', 'TOWN'],
    ]),
    localities: [
      { name: 'Shivamogga City', town: 'Shivamogga', subdivision: 'Shivamogga', postalCodes: ['577201'], externalGeoId: 'IND-KA-SMG-577201', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Vinoba Nagar', town: 'Shivamogga', subdivision: 'Shivamogga', postalCodes: ['577204'], externalGeoId: 'IND-KA-SMG-577204', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Tumakuru',
    lgdCode: '549',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Chikkanayakanahalli', 'Gubbi', 'Koratagere', 'Kunigal', 'Madhugiri', 'Pavagada', 'Sira', 'Tiptur', 'Tumakuru', 'Turuvekere']),
    towns: townsForSubs([
      ['Tumakuru', 'Tumakuru', 'CITY'],
      ['Tiptur', 'Tiptur', 'TOWN'],
      ['Sira', 'Sira', 'TOWN'],
      ['Kunigal', 'Kunigal', 'TOWN'],
      ['Madhugiri', 'Madhugiri', 'TOWN'],
    ]),
    localities: [
      { name: 'Tumakuru City', town: 'Tumakuru', subdivision: 'Tumakuru', postalCodes: ['572101'], externalGeoId: 'IND-KA-TMK-572101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Batawadi', town: 'Tumakuru', subdivision: 'Tumakuru', postalCodes: ['572107'], externalGeoId: 'IND-KA-TMK-572107', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Udupi',
    lgdCode: '550',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Brahmavara', 'Byndoor', 'Hebri', 'Karkala', 'Kaup', 'Kundapura', 'Udupi']),
    towns: townsForSubs([
      ['Udupi', 'Udupi', 'CITY'],
      ['Kundapura', 'Kundapura', 'TOWN'],
      ['Karkala', 'Karkala', 'TOWN'],
      ['Brahmavara', 'Brahmavara', 'TOWN'],
      ['Kaup', 'Kaup', 'TOWN'],
    ]),
    localities: [
      { name: 'Udupi City', town: 'Udupi', subdivision: 'Udupi', postalCodes: ['576101'], externalGeoId: 'IND-KA-UDP-576101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Manipal', town: 'Udupi', subdivision: 'Udupi', postalCodes: ['576104'], externalGeoId: 'IND-KA-UDP-576104', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Malpe', town: 'Udupi', subdivision: 'Udupi', postalCodes: ['576108'], externalGeoId: 'IND-KA-UDP-576108', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Uttara Kannada',
    lgdCode: '551',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Ankola', 'Bhatkal', 'Dandeli', 'Haliyal', 'Honnavar', 'Joida', 'Karwar', 'Kumta', 'Mundgod', 'Siddapur', 'Sirsi', 'Yellapur']),
    towns: townsForSubs([
      ['Karwar', 'Karwar', 'TOWN'],
      ['Sirsi', 'Sirsi', 'TOWN'],
      ['Bhatkal', 'Bhatkal', 'TOWN'],
      ['Dandeli', 'Dandeli', 'TOWN'],
      ['Kumta', 'Kumta', 'TOWN'],
    ]),
    localities: [
      { name: 'Karwar Town', town: 'Karwar', subdivision: 'Karwar', postalCodes: ['581301'], externalGeoId: 'IND-KA-UKD-581301', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Sirsi Town', town: 'Sirsi', subdivision: 'Sirsi', postalCodes: ['581401'], externalGeoId: 'IND-KA-UKD-581401', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Vijayapura',
    lgdCode: '530',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Babaleshwara', 'Basavana Bagewadi', 'Chadchana', 'Devara Hipparagi', 'Indi', 'Kolhara', 'Muddebihala', 'Nidagundi', 'Sindgi', 'Talikote', 'Tikote', 'Vijayapura']),
    towns: townsForSubs([
      ['Vijayapura', 'Vijayapura', 'CITY'],
      ['Indi', 'Indi', 'TOWN'],
      ['Basavana Bagewadi', 'Basavana Bagewadi', 'TOWN'],
      ['Sindgi', 'Sindgi', 'TOWN'],
      ['Muddebihala', 'Muddebihala', 'TOWN'],
    ]),
    localities: [
      { name: 'Vijayapura City', town: 'Vijayapura', subdivision: 'Vijayapura', postalCodes: ['586101'], externalGeoId: 'IND-KA-VJP-586101', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Vijayanagara',
    lgdCode: '738',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Hagaribommanahalli', 'Harapanahalli', 'Hoovina Hadagali', 'Hosapete', 'Kotturu', 'Kudligi']),
    towns: townsForSubs([
      ['Hosapete', 'Hosapete', 'CITY'],
      ['Harapanahalli', 'Harapanahalli', 'TOWN'],
      ['Kudligi', 'Kudligi', 'TOWN'],
      ['Hagaribommanahalli', 'Hagaribommanahalli', 'TOWN'],
    ]),
    localities: [
      { name: 'Hosapete City', town: 'Hosapete', subdivision: 'Hosapete', postalCodes: ['583201'], aliases: ['Hospet'], externalGeoId: 'IND-KA-VJN-583201', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
      { name: 'Hampi', town: 'Hosapete', subdivision: 'Hosapete', postalCodes: ['583239'], externalGeoId: 'IND-KA-VJN-583239', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },

  {
    name: 'Yadgir',
    lgdCode: '635',
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    subdivisions: subs(['Gurmitkal', 'Hunsagi', 'Shahpur', 'Shorapur', 'Wadgera', 'Yadgir']),
    towns: townsForSubs([
      ['Yadgir', 'Yadgir', 'TOWN'],
      ['Shahpur', 'Shahpur', 'TOWN'],
      ['Shorapur', 'Shorapur', 'TOWN'],
    ]),
    localities: [
      { name: 'Yadgir Town', town: 'Yadgir', subdivision: 'Yadgir', postalCodes: ['585201'], externalGeoId: 'IND-KA-YDG-585201', source: INDIA_POST_SRC, sourceUrl: INDIA_POST_URL, verificationStatus: 'MASTER_IMPORTED' },
    ],
  },
];
