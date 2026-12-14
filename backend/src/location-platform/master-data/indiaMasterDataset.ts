/**
 * Authoritative India-Wide Geographic Master Dataset
 *
 * Hierarchy:
 *   India (IN)
 *     -> State / Union Territory (28 States + 8 Union Territories = 36)
 *       -> District (Official LGD / Census Districts per State/UT)
 *         -> Subdistrict / Taluk / Tehsil / Mandal / CD Block / Circle (state-specific terminology)
 *           -> City / Town / Village
 *             -> Locality / Neighbourhood
 *               -> Service Area -> Delivery Polygon (configured separately; never fabricated by import)
 *
 * Sources:
 *   - Local Government Directory (LGD), Ministry of Panchayati Raj, Govt. of India (https://lgdirectory.gov.in)
 *   - Census of India / Office of the Registrar General & Census Commissioner
 *   - India Post PIN Directory
 *
 * Strictly separates geographic existence from delivery serviceability:
 * importing master records NEVER activates delivery or generates fake polygons.
 */

import {
  KARNATAKA_DISTRICTS_MASTER,
  KARNATAKA_MASTER_DATASET_VERSION,
  type MasterDistrictDataset,
} from "./karnatakaMasterDataset.js";

export type IndianStateType = "STATE" | "UNION_TERRITORY";

export type SubdivisionDivisionType =
  | "TALUK"
  | "TALUKA"
  | "TEHSIL"
  | "MANDAL"
  | "CD_BLOCK"
  | "SUB_DIVISION"
  | "CIRCLE"
  | "SUBDISTRICT";

export interface IndiaDistrictSeedRecord {
  name: string;
  displayName?: string;
  lgdCode?: string | null;
  source?: string;
  sourceUrl?: string;
}

export interface IndianStateMasterRecord {
  name: string;
  code: string;
  stateType: IndianStateType;
  lgdCode: string;
  subdivisionLabel: string;
  divisionType: SubdivisionDivisionType;
  source: string;
  sourceUrl: string;
  dataCompleteness: "FULL_HIERARCHY" | "DISTRICTS_VERIFIED";
  districts: IndiaDistrictSeedRecord[];
  detailedDistricts?: MasterDistrictDataset[];
}

export const INDIA_MASTER_DATASET_VERSION = "2026.12-IN-LGD-v1";
const LGD_SOURCE = "Local Government Directory (LGD), Govt. of India";
const LGD_URL = "https://lgdirectory.gov.in";

/**
 * Known renamed / reorganized administrative units across India for reconciliation during import.
 */
export const RENAMED_UNIT_ALIASES: Record<string, string> = {
  // Karnataka
  mysore: "Mysuru",
  bangalore: "Bengaluru Urban",
  "bangalore urban": "Bengaluru Urban",
  "bangalore rural": "Bengaluru Rural",
  gulbarga: "Kalaburagi",
  belgaum: "Belagavi",
  bellary: "Ballari",
  bijapur: "Vijayapura",
  shimoga: "Shivamogga",
  tumkur: "Tumakuru",
  chikmagalur: "Chikkamagaluru",
  mangalore: "Dakshina Kannada",
  bagalkot: "Bagalkote",
  // Other States / UTs
  allahabad: "Prayagraj",
  faizabad: "Ayodhya",
  aurangabad: "Chhatrapati Sambhajinagar",
  osmanabad: "Dharashiv",
  ahmednagar: "Ahilyanagar",
  gurgaon: "Gurugram",
  mewat: "Nuh",
  hoshangabad: "Narmadapuram",
  pondicherry: "Puducherry",
  orissa: "Odisha",
  uttaranchal: "Uttarakhand",
};

function toDistrictRecords(names: string[]): IndiaDistrictSeedRecord[] {
  return names.map((name) => ({
    name,
    displayName: name,
    lgdCode: null,
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
  }));
}

export const INDIA_STATES_AND_UTS_MASTER: IndianStateMasterRecord[] = [
  // ── 28 STATES ─────────────────────────────────────────────────────────────
  {
    name: "Andhra Pradesh",
    code: "AP",
    stateType: "STATE",
    lgdCode: "28",
    subdivisionLabel: "Mandal",
    divisionType: "MANDAL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Alluri Sitharama Raju", "Anakapalli", "Ananthapuramu", "Annamayya", "Bapatla",
      "Chittoor", "Dr. B.R. Ambedkar Konaseema", "East Godavari", "Eluru", "Guntur",
      "Kakinada", "Krishna", "Kurnool", "Nandyal", "NTR",
      "Palnadu", "Parvathipuram Manyam", "Prakasam", "Sri Potti Sriramulu Nellore", "Sri Sathya Sai",
      "Srikakulam", "Tirupati", "Visakhapatnam", "Vizianagaram", "West Godavari",
      "YSR Kadapa",
    ]),
  },
  {
    name: "Arunachal Pradesh",
    code: "AR",
    stateType: "STATE",
    lgdCode: "12",
    subdivisionLabel: "Circle",
    divisionType: "CIRCLE",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Anjaw", "Changlang", "Dibang Valley", "East Kameng", "East Siang",
      "Kamle", "Kra Daadi", "Kurung Kumey", "Lepa Rada", "Lohit",
      "Longding", "Lower Dibang Valley", "Lower Siang", "Lower Subansiri", "Namsai",
      "Pakke Kessang", "Papum Pare", "Shi Yomi", "Siang", "Tawang",
      "Tirap", "Upper Siang", "Upper Subansiri", "West Kameng", "West Siang",
      "Keyi Panyor", "Bichom",
    ]),
  },
  {
    name: "Assam",
    code: "AS",
    stateType: "STATE",
    lgdCode: "18",
    subdivisionLabel: "Revenue Circle",
    divisionType: "CIRCLE",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Bajali", "Baksa", "Barpeta", "Biswanath", "Bongaigaon",
      "Cachar", "Charaideo", "Chirang", "Darrang", "Dhemaji",
      "Dhubri", "Dibrugarh", "Dima Hasao", "Goalpara", "Golaghat",
      "Hailakandi", "Hojai", "Jorhat", "Kamrup", "Kamrup Metropolitan",
      "Karbi Anglong", "Karimganj", "Kokrajhar", "Lakhimpur", "Majuli",
      "Morigaon", "Nagaon", "Nalbari", "Sivasagar", "Sonitpur",
      "South Salmara-Mankachar", "Tamulpur", "Tinsukia", "Udalguri", "West Karbi Anglong",
    ]),
  },
  {
    name: "Bihar",
    code: "BR",
    stateType: "STATE",
    lgdCode: "10",
    subdivisionLabel: "CD Block",
    divisionType: "CD_BLOCK",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Araria", "Arwal", "Aurangabad", "Banka", "Begusarai",
      "Bhagalpur", "Bhojpur", "Buxar", "Darbhanga", "East Champaran",
      "Gaya", "Gopalganj", "Jamui", "Jehanabad", "Kaimur",
      "Katihar", "Khagaria", "Kishanganj", "Lakhisarai", "Madhepura",
      "Madhubani", "Munger", "Muzaffarpur", "Nalanda", "Nawada",
      "Patna", "Purnia", "Rohtas", "Saharsa", "Samastipur",
      "Saran", "Sheikhpura", "Sheohar", "Sitamarhi", "Siwan",
      "Supaul", "Vaishali", "West Champaran",
    ]),
  },
  {
    name: "Chhattisgarh",
    code: "CG",
    stateType: "STATE",
    lgdCode: "22",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Balod", "Baloda Bazar", "Balrampur", "Bastar", "Bemetara",
      "Bijapur", "Bilaspur", "Dantewada", "Dhamtari", "Durg",
      "Gariaband", "Gaurela-Pendra-Marwahi", "Janjgir-Champa", "Jashpur", "Kabirdham",
      "Kanker", "Khairagarh-Chhuikhadan-Gandai", "Kondagaon", "Korba", "Koriya",
      "Mahasamund", "Manendragarh-Chirmiri-Bharatpur", "Mohla-Manpur-Ambagarh Chowki", "Mungeli", "Narayanpur",
      "Raigarh", "Raipur", "Rajnandgaon", "Sakti", "Sarangarh-Bilaigarh",
      "Sukma", "Surajpur", "Surguja",
    ]),
  },
  {
    name: "Goa",
    code: "GA",
    stateType: "STATE",
    lgdCode: "30",
    subdivisionLabel: "Taluka",
    divisionType: "TALUKA",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords(["North Goa", "South Goa"]),
  },
  {
    name: "Gujarat",
    code: "GJ",
    stateType: "STATE",
    lgdCode: "24",
    subdivisionLabel: "Taluka",
    divisionType: "TALUKA",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Ahmedabad", "Amreli", "Anand", "Aravalli", "Banaskantha",
      "Bharuch", "Bhavnagar", "Botad", "Chhota Udaipur", "Dahod",
      "Dang", "Devbhoomi Dwarka", "Gandhinagar", "Gir Somnath", "Jamnagar",
      "Junagadh", "Kheda", "Kutch", "Mahisagar", "Mehsana",
      "Morbi", "Narmada", "Navsari", "Panchmahal", "Patan",
      "Porbandar", "Rajkot", "Sabarkantha", "Surat", "Surendranagar",
      "Tapi", "Vadodara", "Valsad",
    ]),
  },
  {
    name: "Haryana",
    code: "HR",
    stateType: "STATE",
    lgdCode: "06",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Ambala", "Bhiwani", "Charkhi Dadri", "Faridabad", "Fatehabad",
      "Gurugram", "Hisar", "Jhajjar", "Jind", "Kaithal",
      "Karnal", "Kurukshetra", "Mahendragarh", "Nuh", "Palwal",
      "Panchkula", "Panipat", "Rewari", "Rohtak", "Sirsa",
      "Sonipat", "Yamunanagar",
    ]),
  },
  {
    name: "Himachal Pradesh",
    code: "HP",
    stateType: "STATE",
    lgdCode: "02",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Bilaspur", "Chamba", "Hamirpur", "Kangra", "Kinnaur",
      "Kullu", "Lahaul and Spiti", "Mandi", "Shimla", "Sirmaur",
      "Solan", "Una",
    ]),
  },
  {
    name: "Jharkhand",
    code: "JH",
    stateType: "STATE",
    lgdCode: "20",
    subdivisionLabel: "CD Block",
    divisionType: "CD_BLOCK",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Bokaro", "Chatra", "Deoghar", "Dhanbad", "Dumka",
      "East Singhbhum", "Garhwa", "Giridih", "Godda", "Gumla",
      "Hazaribagh", "Jamtara", "Khunti", "Koderma", "Latehar",
      "Lohardaga", "Pakur", "Palamu", "Ramgarh", "Ranchi",
      "Sahibganj", "Seraikela Kharsawan", "Simdega", "West Singhbhum",
    ]),
  },
  {
    name: "Karnataka",
    code: "KA",
    stateType: "STATE",
    lgdCode: "29",
    subdivisionLabel: "Taluk",
    divisionType: "TALUK",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "FULL_HIERARCHY",
    districts: KARNATAKA_DISTRICTS_MASTER.map((d) => ({
      name: d.name,
      displayName: d.displayName || d.name,
      lgdCode: d.lgdCode,
      source: d.source,
      sourceUrl: d.sourceUrl,
    })),
    detailedDistricts: KARNATAKA_DISTRICTS_MASTER,
  },
  {
    name: "Kerala",
    code: "KL",
    stateType: "STATE",
    lgdCode: "32",
    subdivisionLabel: "Taluk",
    divisionType: "TALUK",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Alappuzha", "Ernakulam", "Idukki", "Kannur", "Kasaragod",
      "Kollam", "Kottayam", "Kozhikode", "Malappuram", "Palakkad",
      "Pathanamthitta", "Thiruvananthapuram", "Thrissur", "Wayanad",
    ]),
  },
  {
    name: "Madhya Pradesh",
    code: "MP",
    stateType: "STATE",
    lgdCode: "23",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Agar Malwa", "Alirajpur", "Anuppur", "Ashoknagar", "Balaghat",
      "Barwani", "Betul", "Bhind", "Bhopal", "Burhanpur",
      "Chhatarpur", "Chhindwara", "Damoh", "Datia", "Dewas",
      "Dhar", "Dindori", "Guna", "Gwalior", "Harda",
      "Indore", "Jabalpur", "Jhabua", "Katni", "Khandwa",
      "Khargone", "Maihar", "Mandla", "Mandsaur", "Mauganj",
      "Morena", "Narmadapuram", "Narsinghpur", "Neemuch", "Niwari",
      "Pandhurna", "Panna", "Raisen", "Rajgarh", "Ratlam",
      "Rewa", "Sagar", "Satna", "Sehore", "Seoni",
      "Shahdol", "Shajapur", "Sheopur", "Shivpuri", "Sidhi",
      "Singrauli", "Tikamgarh", "Ujjain", "Umaria", "Vidisha",
    ]),
  },
  {
    name: "Maharashtra",
    code: "MH",
    stateType: "STATE",
    lgdCode: "27",
    subdivisionLabel: "Taluka",
    divisionType: "TALUKA",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Ahilyanagar", "Akola", "Amravati", "Beed", "Bhandara",
      "Buldhana", "Chandrapur", "Chhatrapati Sambhajinagar", "Dharashiv", "Dhule",
      "Gadchiroli", "Gondia", "Hingoli", "Jalgaon", "Jalna",
      "Kolhapur", "Latur", "Mumbai City", "Mumbai Suburban", "Nagpur",
      "Nanded", "Nandurbar", "Nashik", "Palghar", "Parbhani",
      "Pune", "Raigad", "Ratnagiri", "Sangli", "Satara",
      "Sindhudurg", "Solapur", "Thane", "Wardha", "Washim",
      "Yavatmal",
    ]),
  },
  {
    name: "Manipur",
    code: "MN",
    stateType: "STATE",
    lgdCode: "14",
    subdivisionLabel: "Sub-Division",
    divisionType: "SUB_DIVISION",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Bishnupur", "Chandel", "Churachandpur", "Imphal East", "Imphal West",
      "Jiribam", "Kakching", "Kamjong", "Kangpokpi", "Noney",
      "Pherzawl", "Senapati", "Tamenglong", "Tengnoupal", "Thoubal",
      "Ukhrul",
    ]),
  },
  {
    name: "Meghalaya",
    code: "ML",
    stateType: "STATE",
    lgdCode: "17",
    subdivisionLabel: "CD Block",
    divisionType: "CD_BLOCK",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "East Garo Hills", "East Jaintia Hills", "East Khasi Hills", "Eastern West Khasi Hills",
      "North Garo Hills", "Ri Bhoi", "South Garo Hills", "South West Garo Hills",
      "South West Khasi Hills", "West Garo Hills", "West Jaintia Hills", "West Khasi Hills",
    ]),
  },
  {
    name: "Mizoram",
    code: "MZ",
    stateType: "STATE",
    lgdCode: "15",
    subdivisionLabel: "RD Block",
    divisionType: "SUB_DIVISION",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Aizawl", "Champhai", "Hnahthial", "Khawzawl", "Kolasib",
      "Lawngtlai", "Lunglei", "Mamit", "Saiha", "Saitual",
      "Serchhip",
    ]),
  },
  {
    name: "Nagaland",
    code: "NL",
    stateType: "STATE",
    lgdCode: "13",
    subdivisionLabel: "Circle",
    divisionType: "CIRCLE",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Chumoukedima", "Dimapur", "Kiphire", "Kohima", "Longleng",
      "Mokokchung", "Mon", "Niuland", "Noklak", "Peren",
      "Phek", "Shamator", "Tseminyu", "Tuensang", "Wokha",
      "Zunheboto",
    ]),
  },
  {
    name: "Odisha",
    code: "OD",
    stateType: "STATE",
    lgdCode: "21",
    subdivisionLabel: "Tahasil / CD Block",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Angul", "Balangir", "Balasore", "Bargarh", "Bhadrak",
      "Boudh", "Cuttack", "Deogarh", "Dhenkanal", "Gajapati",
      "Ganjam", "Jagatsinghpur", "Jajpur", "Jharsuguda", "Kalahandi",
      "Kandhamal", "Kendrapara", "Kendujhar", "Khordha", "Koraput",
      "Malkangiri", "Mayurbhanj", "Nabarangpur", "Nayagarh", "Nuapada",
      "Puri", "Rayagada", "Sambalpur", "Subarnapur", "Sundargarh",
    ]),
  },
  {
    name: "Punjab",
    code: "PB",
    stateType: "STATE",
    lgdCode: "03",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Amritsar", "Barnala", "Bathinda", "Faridkot", "Fatehgarh Sahib",
      "Fazilka", "Ferozepur", "Gurdaspur", "Hoshiarpur", "Jalandhar",
      "Kapurthala", "Ludhiana", "Malerkotla", "Mansa", "Moga",
      "Pathankot", "Patiala", "Rupnagar", "Sahibzada Ajit Singh Nagar", "Sangrur",
      "Shahid Bhagat Singh Nagar", "Sri Muktsar Sahib", "Tarn Taran",
    ]),
  },
  {
    name: "Rajasthan",
    code: "RJ",
    stateType: "STATE",
    lgdCode: "08",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Ajmer", "Alwar", "Anupgarh", "Balotra", "Banswara",
      "Baran", "Barmer", "Beawar", "Bharatpur", "Bhilwara",
      "Bikaner", "Bundi", "Chittorgarh", "Churu", "Dausa",
      "Deeg", "Dholpur", "Didwana-Kuchaman", "Dudu", "Dungarpur",
      "Gangapur City", "Hanumangarh", "Jaipur", "Jaipur Rural", "Jaisalmer",
      "Jalore", "Jhalawar", "Jhunjhunu", "Jodhpur", "Jodhpur Rural",
      "Karauli", "Kekri", "Khairthal-Tijara", "Kota", "Kotputli-Behror",
      "Nagaur", "Neem Ka Thana", "Pali", "Phalodi", "Pratapgarh",
      "Rajsamand", "Salumbar", "Sanchore", "Sawai Madhopur", "Shahpura",
      "Sikar", "Sirohi", "Sri Ganganagar", "Tonk", "Udaipur",
    ]),
  },
  {
    name: "Sikkim",
    code: "SK",
    stateType: "STATE",
    lgdCode: "11",
    subdivisionLabel: "Sub-Division",
    divisionType: "SUB_DIVISION",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Gangtok", "Gyalshing", "Mangan", "Namchi", "Pakyong", "Soreng",
    ]),
  },
  {
    name: "Tamil Nadu",
    code: "TN",
    stateType: "STATE",
    lgdCode: "33",
    subdivisionLabel: "Taluk",
    divisionType: "TALUK",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Ariyalur", "Chengalpattu", "Chennai", "Coimbatore", "Cuddalore",
      "Dharmapuri", "Dindigul", "Erode", "Kallakurichi", "Kanchipuram",
      "Kanniyakumari", "Karur", "Krishnagiri", "Madurai", "Mayiladuthurai",
      "Nagapattinam", "Namakkal", "Nilgiris", "Perambalur", "Pudukkottai",
      "Ramanathapuram", "Ranipet", "Salem", "Sivaganga", "Tenkasi",
      "Thanjavur", "Theni", "Thoothukudi", "Tiruchirappalli", "Tirunelveli",
      "Tirupathur", "Tiruppur", "Tiruvallur", "Tiruvannamalai", "Tiruvarur",
      "Vellore", "Viluppuram", "Virudhunagar",
    ]),
  },
  {
    name: "Telangana",
    code: "TS",
    stateType: "STATE",
    lgdCode: "36",
    subdivisionLabel: "Mandal",
    divisionType: "MANDAL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Adilabad", "Bhadradri Kothagudem", "Hanumakonda", "Hyderabad", "Jagtial",
      "Jangaon", "Jayashankar Bhupalpally", "Jogulamba Gadwal", "Kamareddy", "Karimnagar",
      "Khammam", "Kumuram Bheem Asifabad", "Mahabubabad", "Mahabubnagar", "Mancherial",
      "Medak", "Medchal-Malkajgiri", "Mulugu", "Nagarkurnool", "Nalgonda",
      "Narayanpet", "Nirmal", "Nizamabad", "Peddapalli", "Rajanna Sircilla",
      "Rangareddy", "Sangareddy", "Siddipet", "Suryapet", "Vikarabad",
      "Wanaparthy", "Warangal", "Yadadri Bhuvanagiri",
    ]),
  },
  {
    name: "Tripura",
    code: "TR",
    stateType: "STATE",
    lgdCode: "16",
    subdivisionLabel: "Sub-Division",
    divisionType: "SUB_DIVISION",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Dhalai", "Gomati", "Khowai", "North Tripura", "Sepahijala",
      "South Tripura", "Unakoti", "West Tripura",
    ]),
  },
  {
    name: "Uttar Pradesh",
    code: "UP",
    stateType: "STATE",
    lgdCode: "09",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Agra", "Aligarh", "Ambedkar Nagar", "Amethi", "Amroha",
      "Auraiya", "Ayodhya", "Azamgarh", "Baghpat", "Bahraich",
      "Ballia", "Balrampur", "Banda", "Barabanki", "Bareilly",
      "Basti", "Bhadohi", "Bijnor", "Budaun", "Bulandshahr",
      "Chandauli", "Chitrakoot", "Deoria", "Etah", "Etawah",
      "Farrukhabad", "Fatehpur", "Firozabad", "Gautam Buddha Nagar", "Ghaziabad",
      "Ghazipur", "Gonda", "Gorakhpur", "Hamirpur", "Hapur",
      "Hardoi", "Hathras", "Jalaun", "Jaunpur", "Jhansi",
      "Kannauj", "Kanpur Dehat", "Kanpur Nagar", "Kasganj", "Kaushambi",
      "Kheri", "Kushinagar", "Lalitpur", "Lucknow", "Maharajganj",
      "Mahoba", "Mainpuri", "Mathura", "Mau", "Meerut",
      "Mirzapur", "Moradabad", "Muzaffarnagar", "Pilibhit", "Pratapgarh",
      "Prayagraj", "Raebareli", "Rampur", "Saharanpur", "Sambhal",
      "Sant Kabir Nagar", "Shahjahanpur", "Shamli", "Shravasti", "Siddharthnagar",
      "Sitapur", "Sonbhadra", "Sultanpur", "Unnao", "Varanasi",
    ]),
  },
  {
    name: "Uttarakhand",
    code: "UK",
    stateType: "STATE",
    lgdCode: "05",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Almora", "Bageshwar", "Chamoli", "Champawat", "Dehradun",
      "Haridwar", "Nainital", "Pauri Garhwal", "Pithoragarh", "Rudraprayag",
      "Tehri Garhwal", "Udham Singh Nagar", "Uttarkashi",
    ]),
  },
  {
    name: "West Bengal",
    code: "WB",
    stateType: "STATE",
    lgdCode: "19",
    subdivisionLabel: "CD Block",
    divisionType: "CD_BLOCK",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Alipurduar", "Bankura", "Birbhum", "Cooch Behar", "Dakshin Dinajpur",
      "Darjeeling", "Hooghly", "Howrah", "Jalpaiguri", "Jhargram",
      "Kalimpong", "Kolkata", "Malda", "Murshidabad", "Nadia",
      "North 24 Parganas", "Paschim Bardhaman", "Paschim Medinipur", "Purba Bardhaman", "Purba Medinipur",
      "Purulia", "South 24 Parganas", "Uttar Dinajpur",
    ]),
  },

  // ── 8 UNION TERRITORIES ───────────────────────────────────────────────────
  {
    name: "Andaman and Nicobar Islands",
    code: "AN",
    stateType: "UNION_TERRITORY",
    lgdCode: "35",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Nicobar", "North and Middle Andaman", "South Andaman",
    ]),
  },
  {
    name: "Chandigarh",
    code: "CH",
    stateType: "UNION_TERRITORY",
    lgdCode: "04",
    subdivisionLabel: "Sub-Division",
    divisionType: "SUB_DIVISION",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords(["Chandigarh"]),
  },
  {
    name: "Dadra and Nagar Haveli and Daman and Diu",
    code: "DH",
    stateType: "UNION_TERRITORY",
    lgdCode: "38",
    subdivisionLabel: "Taluka",
    divisionType: "TALUKA",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords(["Dadra and Nagar Haveli", "Daman", "Diu"]),
  },
  {
    name: "Delhi",
    code: "DL",
    stateType: "UNION_TERRITORY",
    lgdCode: "07",
    subdivisionLabel: "Sub-Division",
    divisionType: "SUB_DIVISION",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Central Delhi", "East Delhi", "New Delhi", "North Delhi", "North East Delhi",
      "North West Delhi", "Shahdara", "South Delhi", "South East Delhi", "South West Delhi",
      "West Delhi",
    ]),
  },
  {
    name: "Jammu and Kashmir",
    code: "JK",
    stateType: "UNION_TERRITORY",
    lgdCode: "01",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords([
      "Anantnag", "Bandipora", "Baramulla", "Budgam", "Doda",
      "Ganderbal", "Jammu", "Kathua", "Kishtwar", "Kulgam",
      "Kupwara", "Poonch", "Pulwama", "Rajouri", "Ramban",
      "Reasi", "Samba", "Shopian", "Srinagar", "Udhampur",
    ]),
  },
  {
    name: "Ladakh",
    code: "LA",
    stateType: "UNION_TERRITORY",
    lgdCode: "37",
    subdivisionLabel: "Tehsil",
    divisionType: "TEHSIL",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords(["Kargil", "Leh"]),
  },
  {
    name: "Lakshadweep",
    code: "LD",
    stateType: "UNION_TERRITORY",
    lgdCode: "31",
    subdivisionLabel: "Sub-Division",
    divisionType: "SUB_DIVISION",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords(["Lakshadweep"]),
  },
  {
    name: "Puducherry",
    code: "PY",
    stateType: "UNION_TERRITORY",
    lgdCode: "34",
    subdivisionLabel: "Taluk / Commune",
    divisionType: "TALUK",
    source: LGD_SOURCE,
    sourceUrl: LGD_URL,
    dataCompleteness: "DISTRICTS_VERIFIED",
    districts: toDistrictRecords(["Karaikal", "Mahe", "Puducherry", "Yanam"]),
  },
];

export const INDIA_STATE_COUNT = INDIA_STATES_AND_UTS_MASTER.filter((s) => s.stateType === "STATE").length;
export const INDIA_UT_COUNT = INDIA_STATES_AND_UTS_MASTER.filter((s) => s.stateType === "UNION_TERRITORY").length;
export { KARNATAKA_MASTER_DATASET_VERSION };
