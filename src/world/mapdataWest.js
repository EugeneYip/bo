// =============================================================================
//  WESTWARD EXTENSION: local streets of Allston, BU, Longwood and Mission Hill (WEST_ROADS),
//  Harvard, HBS / athletics, Cambridgeport and West Cambridge (HARVARD_ROADS)
// =============================================================================
// Imported from the geodata reference (src/world/geo/streets.json: City of Boston / City of Cambridge
// open data, ODC-PDDL) already in the game frame: clipped to the extension zones, simplified to 2 m,
// joined across short carriageway gaps, pieces running along an arterial dropped, loose ends snapped
// onto the hand-authored arterials in mapdata.js. Spread into ROADS by mapdata.js.
// NOTE: pairs here are game (x, z) with z = south, unlike mapdata.js's [x, n] (n = north).
const L = (...a) => {
  const p = [];
  for (let i = 0; i < a.length; i += 2) p.push({ x: a[i], z: a[i + 1] });
  return p;
};

export const WEST_ROADS = [
  { name: 'Aberdeen Street', type: 'street', pts: L(-1698.8, 182.3, -1697.2, 284.4) }, // bu_south
  { name: 'Alcott Street', type: 'street', pts: L(-2684.1, -904.7, -2695.2, -901.1, -2713.5, -904.2) }, // allston
  { name: 'Alleghany Street', type: 'street', pts: L(-1857.2, 913.3, -1892.6, 882.5) }, // missionhill
  { name: 'Allston Street', type: 'street', pts: L(-2843.7, -664.6, -2856.2, -647.5, -2920.3, -583.9, -2960.3, -530.3, -3034.7, -447.7, -3091.5, -375.6, -3099.1, -366.1) }, // allston
  { name: 'Almy Street', type: 'street', pts: L(-2262.7, -882.9, -2148.4, -880.1) }, // allston
  { name: 'Amboy Street', type: 'street', pts: L(-2269.5, -903.1, -2305.7, -900.9) }, // allston
  { name: 'Annunciation Road', type: 'street', pts: L(-1401.6, 928, -1348.6, 954.8, -1340.6, 954.4, -1298.2, 909.1, -1300.6, 902.1, -1328.6, 886.5, -1311.3, 852.4) }, // missionhill
  { name: 'Armington Street', type: 'street', pts: L(-3041.1, -653.5, -2946.8, -651.7) }, // allston
  { name: 'Ashford Street', type: 'street', pts: L(-2240.3, -526.2, -2409.3, -609.5, -2451.2, -631.3, -2501.3, -656.7, -2650.5, -667.5) }, // allston
  { name: 'Ashford Terrace', type: 'street', pts: L(-2477.1, -644.6, -2462.3, -673.9) }, // allston
  { name: 'Babbitt Street', type: 'street', pts: L(-1735.8, -38.4, -1689.5, -28.2) }, // bu_south
  { name: 'Babcock Street', type: 'street', pts: L(-2295.5, -418.2, -2293.3, -423, -2220.6, -561.3) }, // allston
  { name: 'Barrows Street', type: 'street', pts: L(-3011.2, -703.2, -3009.6, -652.3) }, // allston
  { name: 'Bay State Road', type: 'street', pts: L(-1787.2, -195.8, -1780.3, -198.3, -1765.5, -191.9, -1696.7, -193.2, -1691.5, -182.8, -1637.4, -183.7, -1624.1, -175.8, -1614.4, -161.6, -1604.7, -161.3, -1514.1, -165.4, -1472, -173) }, // bu_north
  { name: 'Bellvista Road', type: 'street', pts: L(-3099.1, -301.4, -3074.1, -281.2, -3043.9, -234.8, -3030, -222.1) }, // allston
  { name: 'Binney Street', type: 'street', pts: L(-2008.7, 713, -1831.5, 676.4) }, // longwood
  { name: 'Blackfan Circle', type: 'street', pts: L(-1834.1, 721, -1779.8, 708.7, -1725.5, 688.8, -1717.6, 690.9, -1680.9, 717.2) }, // longwood
  { name: 'Blaine Street', type: 'street', pts: L(-2929.8, -885, -2958.9, -833.3) }, // allston
  { name: 'Brainerd Road', type: 'street', pts: L(-2717.6, -379.2, -2898.8, -318.5, -2950.7, -293.4, -3000.4, -268.8) }, // allston
  { name: 'Braintree Street', type: 'street', pts: L(-2738, -785, -2834.6, -847, -2949.4, -894.5) }, // allston
  { name: 'Braves Field Way', type: 'street', pts: L(-2276.4, -456.5, -2154.9, -389.8) }, // allston
  { name: 'Buick Street', type: 'street', pts: L(-2055.5, -273.5, -2053.6, -279.8, -2014.5, -351.1) }, // allston
  { name: 'Calumet Street', type: 'street', pts: L(-1885.8, 852.6, -1919.2, 907.1) }, // missionhill
  { name: 'Calumet Street', type: 'street', pts: L(-1919.5, 913.3, -1832.5, 998.2) }, // missionhill
  { name: 'Cambridge Terrace', type: 'street', pts: L(-3070.3, -691.7, -3068.7, -635.4, -3040.7, -636.6) }, // allston
  { name: 'Chester Street', type: 'street', pts: L(-2648.5, -449.3, -2597.1, -552, -2593.9, -558.4, -2541.3, -660.3) }, // allston
  { name: 'Children\'s Way', type: 'street', pts: L(-1917.7, 725.6, -1900.2, 721, -1920.5, 694.9) }, // longwood
  { name: 'Clevemont Avenue', type: 'street', pts: L(-3009.2, -789, -2980.2, -772.9) }, // allston
  { name: 'Corey Road', type: 'street', pts: L(-3098.4, -205.8, -3000.4, -268.8) }, // allston
  { name: 'Cornelia Court', type: 'street', pts: L(-1613.7, 951.7, -1590.8, 931.2) }, // missionhill
  { name: 'Cornelia Street', type: 'street', pts: L(-1566.3, 908.9, -1590.8, 931.2) }, // missionhill
  { name: 'Crossover Street', type: 'street', pts: L(-1965.3, 548.5, -1952.1, 567.9) }, // longwood
  { name: 'Deaconess Road', type: 'street', pts: L(-1994.9, 593.1, -1962, 642.2) }, // longwood
  { name: 'Denby Road', type: 'street', pts: L(-2817.8, -749.4, -2840.4, -831.4) }, // allston
  { name: 'Emery Road', type: 'street', pts: L(-2881.3, -729, -2889.2, -765.3, -2866.6, -794.8) }, // allston
  { name: 'Empire Street', type: 'street', pts: L(-2514.1, -857.5, -2433.5, -872.6, -2380.8, -879) }, // allston
  { name: 'Everett Street', type: 'street', pts: L(-3033.6, -744.1, -2994.3, -814.9, -2982.4, -852.1, -2973.9, -852.2, -2949.4, -894.5) }, // allston
  { name: 'Farrington Avenue', type: 'street', pts: L(-2742.4, -695.4, -2652.7, -692.5) }, // allston
  { name: 'Fenwood Road', type: 'street', pts: L(-2043.8, 662.6, -1939, 807.7, -1934.1, 814.1) }, // longwood
  { name: 'Fordham Road', type: 'street', pts: L(-2569, -540.3, -2611.7, -438.9) }, // allston
  { name: 'Francis Street', type: 'street', pts: L(-1876.9, 852, -1991.9, 690.8, -2016, 652.7, -2046.7, 606.1, -2059.2, 599.2) }, // longwood
  { name: 'Franklin Street', type: 'street', pts: L(-2724.5, -860.9, -2716, -904.7) }, // allston
  { name: 'Fuller Street', type: 'street', pts: L(-2439.5, -336.5, -2446.5, -395, -2454.8, -437.1, -2474.4, -471.5) }, // allston (on into Brookline, phase 2)
  { name: 'Gardner Street', type: 'street', pts: L(-2745.6, -649.5, -2563.3, -618, -2349.2, -519.6, -2265.4, -476.7) }, // allston
  { name: 'Gardner Terrace', type: 'street', pts: L(-2467.5, -575.1, -2481.6, -544.6) }, // allston
  { name: 'Glenville Avenue', type: 'street', pts: L(-2748.8, -508.6, -2863.6, -470.4, -2894.8, -455.3, -2962.9, -432.5, -2976, -431.8, -2993.4, -436.8, -3022.5, -461.6) }, // allston
  { name: 'Glenville Terrace', type: 'street', pts: L(-2747.7, -509, -2708.8, -515.3) }, // allston
  { name: 'Gorham Street', type: 'street', pts: L(-2823.9, -343.9, -2844.6, -408.1, -2851.6, -427.5) }, // allston
  { name: 'Granby Street', type: 'street', pts: L(-1594.3, -213, -1629.3, -83.4, -1631.6, -75.7, -1632, -74.5) }, // bu_north
  { name: 'Greylock Road', type: 'street', pts: L(-2954.1, -538.5, -2863.6, -470.4) }, // allston
  { name: 'Griggs Place', type: 'street', pts: L(-2916.1, -588.3, -2961.3, -576.5, -2969.6, -606.8, -2941.5, -616.5) }, // allston
  { name: 'Griggs Street', type: 'street', pts: L(-2876.8, -326, -2898.1, -390, -2903.7, -410.3) }, // allston
  { name: 'Guest Street', type: 'street', pts: L(-3052.1, -904.3, -3027.5, -890.7, -2996, -860.5, -2982.4, -852.1) }, // allston
  { name: 'Hano Street', type: 'street', pts: L(-2909.5, -720, -2917.7, -750.4, -2951.1, -802.5, -2950, -808.1, -2901.8, -872.9) }, // allston
  { name: 'Harry Agganis Way', type: 'street', pts: L(-2176.6, -350.7, -2109.3, -470) }, // allston
  { name: 'Hartley Terrace', type: 'street', pts: L(-2435.5, -660.5, -2451.2, -631.3) }, // allston
  { name: 'Harvard Terrace', type: 'street', pts: L(-2742.7, -685.5, -2793.7, -690.7) }, // allston
  { name: 'Harvester Street', type: 'street', pts: L(-3038.9, -794.7, -3012.6, -783.1) }, // allston
  { name: 'Higgins Street', type: 'street', pts: L(-2885.4, -618.7, -2911.2, -643.7, -2893.6, -684.3) }, // allston
  { name: 'Higgins Street', type: 'street', pts: L(-2911.2, -643.7, -2918.6, -629.1, -2941.5, -616.5) }, // allston
  { name: 'High Rock Way', type: 'street', pts: L(-3038.6, -602, -3067.5, -598.3, -3087.4, -605.1, -3100, -614.7) }, // allston
  { name: 'Highgate Street', type: 'street', pts: L(-2707.1, -785.1, -2696.5, -720.1, -2698, -694.3) }, // allston
  { name: 'Hollis Place', type: 'street', pts: L(-2911.7, -592.9, -2885.5, -565.8) }, // allston
  { name: 'Hooker Street', type: 'street', pts: L(-2422.4, -904.9, -2438.8, -903.3, -2527.3, -884.7, -2548.6, -883, -2567, -885.5, -2572.6, -888, -2591.2, -886.8) }, // allston
  { name: 'Horadan Way', type: 'street', pts: L(-1646.7, 898.3, -1590.8, 931.2, -1532.2, 965.4, -1465, 995) }, // missionhill
  { name: 'Imrie Road', type: 'street', pts: L(-3043, -696.9, -3038, -591.9) }, // allston
  { name: 'Islington Street', type: 'street', pts: L(-2946.8, -651.7, -2940.4, -701.4) }, // allston
  { name: 'Jimmy Fund Way', type: 'street', pts: L(-1961.3, 643.1, -1922.9, 695.3) }, // longwood
  { name: 'Joslin Place', type: 'street', pts: L(-1951, 641.2, -1984.3, 591.5) }, // longwood
  { name: 'Kelton Street', type: 'street', pts: L(-3099.9, -385.1, -2983.6, -251.1) }, // allston
  { name: 'Lincoln Street', type: 'street', pts: L(-2821.1, -904.6, -2653.4, -827.9, -2634.4, -822.4, -2575.1, -831.8, -2544.1, -850.5, -2519, -856.8) }, // allston
  { name: 'Linden Street', type: 'street', pts: L(-2670.3, -792.9, -2653.6, -706.5, -2650.5, -667.5, -2661, -610.9, -2670.7, -586.3) }, // allston
  { name: 'Long Avenue', type: 'street', pts: L(-2969.7, -519.7, -2963.1, -503.5, -2946.2, -484.9, -2960.6, -461.1, -2964.7, -447.1, -2951.2, -394.6) }, // allston
  { name: 'Malvern Street', type: 'street', pts: L(-2409.3, -609.5, -2466.4, -490.1) }, // allston
  { name: 'Mansfield Street', type: 'street', pts: L(-2610.7, -805.7, -2630.1, -903.8) }, // allston
  { name: 'Mcgreevey Way', type: 'street', pts: L(-1601.7, 888.8, -1507.3, 942.2, -1446.7, 975.6) }, // missionhill
  { name: 'Miner Street', type: 'street', pts: L(-1673.8, 164.8, -1670.4, 247.7) }, // bu_south
  { name: 'Oswald Street', type: 'street', pts: L(-1857, 974.3, -1872.9, 984.4, -1886.2, 999.6) }, // missionhill
  { name: 'Palace Road', type: 'street', pts: L(-1659.1, 827.3, -1630.1, 806.1, -1592.4, 765.9) }, // longwood
  { name: 'Park Vale Avenue', type: 'street', pts: L(-2790.5, -640.5, -2809.7, -588.3, -2808.8, -518.8, -2800.7, -491.1) }, // allston
  { name: 'Pauline Bennett Way', type: 'street', pts: L(-1507.3, 942.2, -1532.2, 965.4, -1558.1, 987.7) }, // missionhill
  { name: 'Penniman Road', type: 'street', pts: L(-2867, -859.7, -2933.4, -774) }, // allston
  { name: 'Pilgrim Road', type: 'street', pts: L(-2048.3, 604.4, -1941.9, 583.9, -1937.4, 589.7) }, // longwood
  { name: 'Pilgrim Road', type: 'street', pts: L(-1789.6, 560.6, -1806.5, 570.4, -1821.7, 574.3, -1862.5, 572.1) }, // longwood
  { name: 'Ponce Way', type: 'street', pts: L(-1511.5, 901, -1537.6, 925.1) }, // missionhill
  { name: 'Pratt Street', type: 'street', pts: L(-2653.6, -706.5, -2506.9, -697.1, -2509.2, -658.1) }, // allston
  { name: 'Prentiss Street', type: 'street', pts: L(-1362.9, 999.3, -1433.8, 961.9) }, // missionhill
  { name: 'Price Road', type: 'street', pts: L(-2912.3, -449.7, -2924, -469, -2946.2, -484.9) }, // allston
  { name: 'Quint Avenue', type: 'street', pts: L(-2837.9, -479, -2848.4, -517.1, -2849.6, -593.9, -2826.1, -656.6) }, // allston
  { name: 'Radcliffe Road', type: 'street', pts: L(-2847.4, -509.5, -2881.9, -531.6) }, // allston
  { name: 'Redford Street', type: 'street', pts: L(-2953.1, -393.9, -2915.5, -310.9) }, // allston
  { name: 'Reedsdale Street', type: 'street', pts: L(-2633, -569.2, -2682.4, -475.4) }, // allston
  { name: 'Royal Street', type: 'street', pts: L(-2579.3, -811.5, -2596.5, -904.2) }, // allston
  { name: 'Rugg Road', type: 'street', pts: L(-2850.6, -738.9, -2866.6, -794.8, -2841.2, -829.1, -2834.6, -847) }, // allston
  { name: 'Sachem Street', type: 'street', pts: L(-1890.7, 942.4, -1919.2, 979.7) }, // missionhill
  { name: 'Saint Albans Road', type: 'street', pts: L(-1909.5, 801.1, -1941.1, 808.3) }, // longwood
  { name: 'Saint Alphonsus Street', type: 'street', pts: L(-1603.6, 865.3, -1725.4, 960.7, -1744.7, 979.2, -1775.6, 999.8) }, // missionhill
  { name: 'Sawyer Terrace', type: 'street', pts: L(-2427, -618.8, -2411.1, -648.1, -2396.9, -640.9) }, // allston
  { name: 'Scottfield Road', type: 'street', pts: L(-3011, -398, -3055.5, -333) }, // allston
  { name: 'Seattle Street', type: 'street', pts: L(-2296.9, -851.6, -2307.1, -904.7) }, // allston
  { name: 'Shattuck Street', type: 'street', pts: L(-1832.6, 815.2, -1880.3, 771, -1938.6, 698) }, // longwood
  { name: 'Silber Way', type: 'street', pts: L(-1502.4, -213, -1540, -64) }, // bu_north
  { name: 'Sinclair Road', type: 'street', pts: L(-3038.9, -794.7, -3057, -755.4) }, // allston
  { name: 'Smith Street', type: 'street', pts: L(-1539.3, 999.2, -1669.9, 917.2) }, // missionhill
  { name: 'Smith Street', type: 'street', pts: L(-1673, 919.7, -1548.2, 999.2) }, // missionhill
  { name: 'Sorrento Street', type: 'street', pts: L(-2337.2, -847.1, -2344.6, -894.9) }, // allston
  { name: 'Spofford Road', type: 'street', pts: L(-2836.2, -432.2, -2849.1, -474.8) }, // allston
  { name: 'Thor Terrace', type: 'street', pts: L(-2798.4, -755.6, -2793.2, -706.7) }, // allston
  { name: 'University Road', type: 'street', pts: L(-1781.1, -224.5, -1815.4, -121.2, -1806.2, -109.1) }, // allston
  { name: 'Vining Street', type: 'street', pts: L(-2058.6, 708.3, -2051.2, 708, -2040.8, 720.5, -2017.8, 751.6, -2014.6, 752.8, -1954.8, 740.7) }, // longwood
  { name: 'Wadsworth Street', type: 'street', pts: L(-2506.9, -695.2, -2435.5, -660.5, -2421.6, -653.7) }, // allston
  { name: 'Walbridge Street', type: 'street', pts: L(-2985.8, -391.7, -2947, -284.6, -2938.3, -272.8) }, // allston
  { name: 'Ward Street', type: 'street', pts: L(-1417.1, 944.2, -1492.5, 907.9, -1603.6, 865.3) }, // missionhill
  { name: 'Webley Street', type: 'street', pts: L(-2974.8, -650.6, -2976.8, -608.5) }, // allston
  { name: 'Wigglesworth Street', type: 'street', pts: L(-1806.1, 899.7, -1766.8, 862.4) }, // missionhill
  { name: 'Wilton Street', type: 'street', pts: L(-2762.4, -767.2, -2781.5, -822.1) }, // allston
  { name: 'Wilton Terrace', type: 'street', pts: L(-2777.6, -810.9, -2805.6, -800.6) }, // allston
  { name: 'Windom Street', type: 'street', pts: L(-2256.9, -856, -2269.5, -903.1) }, // allston
  { name: 'Woodstock Avenue', type: 'street', pts: L(-3098.8, -261, -3036.2, -310.5) }, // allston
];

// phase 2: Harvard Square / Yard / river houses, HBS and athletics, Cambridgeport, West Cambridge. The HBS
// campus drives are lanes; streets round the Square are narrow (9 m, no parking); no road enters Harvard Yard.
export const HARVARD_ROADS = [
  { name: 'Abby Road', type: 'street', pts: L(-3013.4, -1202.2, -3036, -1218.6, -3048.6, -1222.9) }, // allston_n
  { name: 'Acacia Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2097.3, -1818, -2146.5, -1847.7) }, // cambridge
  { name: 'Academic Way', type: 'street', pts: L(-2408.1, -1228.6, -2396.9, -1213.6, -2390.8, -1191.4, -2397.2, -1126.3, -2381.7, -1103.7, -2369.7, -1070.9, -2368.6, -1058.8, -2362.9, -1054.4) }, // allston_n
  { name: 'Acorn Street', type: 'street', pts: L(-1617.7, -663.4, -1663.8, -611.2) }, // cambridge
  { name: 'Adamson Street', type: 'street', pts: L(-2884.2, -1002.4, -2804.7, -963.7, -2716, -904.7) }, // allston_n
  { name: 'Akron Street', type: 'street', pts: L(-1768.2, -1125.3, -1721.1, -1119.8) }, // cambridge
  { name: 'Albany Street', type: 'street', pts: L(-1087.7, -817.8, -1220, -760) }, // cambridge
  { name: 'Alcott Street', type: 'street', pts: L(-2630.1, -903.8, -2673.1, -909.2, -2684.1, -904.7) }, // allston_n
  { name: 'Aldie Street', type: 'street', pts: L(-2706.4, -954.1, -2859.8, -1040.9) }, // allston_n
  { name: 'Allston Street', type: 'street', pts: L(-1726, -898.2, -1661.4, -813.9, -1631.2, -785.2, -1593.2, -741.4, -1521.3, -646.1, -1508.4, -625) }, // cambridge
  { name: 'Amesbury Street', type: 'street', pts: L(-1555.6, -411.5, -1557.3, -468.5, -1558.9, -491.9) }, // cambridge
  { name: 'Andrew Street', type: 'street', pts: L(-1636.4, -924.1, -1696, -854.7) }, // cambridge
  { name: 'Antwerp Street', type: 'street', pts: L(-3044.4, -1006.1, -2935.2, -1152.2, -2873.3, -1234, -2871.8, -1257.7) }, // allston_n
  { name: 'Appian Way', type: 'street', pts: L(-2645.9, -1112.1, -2661.4, -1072.9, -2669.8, -1041.7) }, // allston_n
  { name: 'Appian Way', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1920.6, -1822.9, -1995.7, -1773.2) }, // cambridge
  { name: 'Arden Street', type: 'street', pts: L(-2531.7, -884.3, -2534.1, -938.2, -2548.6, -974.6) }, // allston_n
  { name: 'Arrow Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1659.3, -1445.7, -1668.7, -1443.3, -1729.7, -1493) }, // cambridge
  { name: 'Ascot Street', type: 'street', pts: L(-3022, -1036.1, -3056.3, -1061.8) }, // allston_n
  { name: 'Ash Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2193.6, -1716.7, -2140.3, -1777.3, -2108.6, -1798.6, -2071.7, -1861.3) }, // cambridge
  { name: 'Ash Street Place', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2097.3, -1818, -2063.1, -1796.3) }, // cambridge
  { name: 'Ashton Place', type: 'street', pts: L(-1476.3, -1716.2, -1508.6, -1729.6) }, // cambridge
  { name: 'Athens Street', type: 'street', pts: L(-1708.6, -1436.8, -1745.6, -1369.7) }, // cambridge
  { name: 'Athol Street', type: 'street', pts: L(-2703, -1143.6, -2788.1, -1001) }, // allston_n
  { name: 'Auburn Park', type: 'street', pts: L(-1266.5, -916, -1285.7, -938.6) }, // cambridge
  { name: 'Auburn Street', type: 'street', pts: L(-1414.8, -1085.6, -1416.3, -1076.8, -1343.1, -1002.4, -1285.7, -938.6) }, // cambridge
  { name: 'Audrey Street', type: 'street', pts: L(-1524.9, -429.4, -1519.4, -524.9) }, // cambridge
  { name: 'Bagnal Street', type: 'street', pts: L(-2827.6, -1023.5, -2801.4, -1066.9) }, // allston_n
  { name: 'Ballord Place', type: 'street', pts: L(-1669.5, -1017.1, -1703.3, -1012.3) }, // cambridge
  { name: 'Banks Street', type: 'street', pts: L(-1711.9, -1144.3, -1734.9, -1087.7) }, // cambridge
  { name: 'Banks Street', type: 'street', pts: L(-1702.5, -1198, -1697.1, -1235.2, -1694, -1316.2, -1677, -1413.8) }, // cambridge
  { name: 'Batten Way', type: 'lane', pts: L(-2183.4, -1120, -2176.3, -1171.9, -2156.9, -1203.3) }, // allston_n
  { name: 'Bay Street', type: 'street', pts: L(-1501.9, -1300.2, -1525.8, -1262, -1562.7, -1202.2) }, // cambridge
  { name: 'Bayard Street', type: 'street', pts: L(-2627.8, -1026.8, -2525, -1066.2) }, // allston_n
  { name: 'Belvidere Place', type: 'street', pts: L(-1527.8, -1222.5, -1507.6, -1251.4) }, // cambridge
  { name: 'Bennett Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2065.9, -1665.1, -2007.7, -1614.8) }, // cambridge
  { name: 'Benson Street', type: 'street', pts: L(-3000.4, -1065.1, -3036, -1091.9) }, // allston_n
  { name: 'Berkeley Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2038.3, -1946.9, -2029.9, -1930.6, -1989.6, -1946.3) }, // cambridge
  { name: 'Bertram Street', type: 'street', pts: L(-2452.8, -1134.5, -2484.8, -1141.6, -2514.6, -1160.8) }, // allston_n
  { name: 'Blackstone Street', type: 'street', pts: L(-1749.3, -892.2, -1754.6, -926, -1737.6, -1044.7) }, // cambridge
  { name: 'Blanche Street', type: 'street', pts: L(-1159.8, -915.4, -1133.8, -934) }, // cambridge
  { name: 'Bow Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1730, -1493, -1752, -1508, -1776.7, -1527) }, // fix
  { name: 'Bradbury Street', type: 'street', pts: L(-2706.4, -954.1, -2668.2, -946.6, -2640.5, -952) }, // allston_n
  { name: 'Bradbury Street', type: 'street', pts: L(-2297.7, -1889.7, -2337.1, -1901.5) }, // cambridge
  { name: 'Brattle Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1893, -1650, -1946.4, -1655.9, -1950.5, -1660, -1986.3, -1754.8, -2006.5, -1794.8, -2026.1, -1822.3, -2071.7, -1861.3, -2174.5, -1929.2, -2193, -1946.8) }, // cambridge
  { name: 'Brentwood Street', type: 'street', pts: L(-2807.4, -1125.5, -2669.8, -1041.7) }, // allston_n
  { name: 'Brewer Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2118.2, -1755.6, -2158.8, -1708, -2182.2, -1695.5) }, // cambridge
  { name: 'Broadway', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1451, -1507, -1586, -1614, -1605, -1630, -1647, -1678, -1697, -1741) }, // fix
  { name: 'Brookline Place', type: 'street', pts: L(-1233.4, -941, -1334.2, -861.2) }, // cambridge
  { name: 'Brookline Street', type: 'street', pts: L(-1765.3, -430.9, -1750.5, -443.5, -1736.6, -467.9, -1690.4, -530.1, -1644.6, -584.7, -1576.1, -661.7, -1500, -760) }, // cambridge
  { name: 'Brookline Street', type: 'street', pts: L(-1736.6, -467.9, -1736, -462.5, -1752.9, -424.6) }, // cambridge
  { name: 'Brookline Street', type: 'street', pts: L(-1468.2, -760, -1192.6, -1017.9) }, // cambridge
  { name: 'Brown Street', type: 'street', pts: L(-2240.3, -1946.9, -2268.3, -1905.1) }, // cambridge
  { name: 'Bryant Street', type: 'street', pts: L(-1691.9, -1934.3, -1604.4, -1936.2, -1493.6, -1937.9, -1451.3, -1925.2) }, // cambridge
  { name: 'Callender Street', type: 'street', pts: L(-1561, -1103.8, -1604.4, -1098.6, -1674.8, -1112.3) }, // cambridge
  { name: 'Cambridge Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1451, -1638, -1697, -1741, -1772, -1782, -1815, -1790, -1856.3, -1793) }, // fix
  { name: 'Centre Street', type: 'street', pts: L(-1450.9, -1333.6, -1491.9, -1356.3) }, // cambridge
  { name: 'Chalk Street', type: 'street', pts: L(-1596.5, -938, -1539.9, -875.7) }, // cambridge
  { name: 'Chestnut Street', type: 'street', pts: L(-1589.4, -499.3, -1666.2, -614.5, -1769.4, -746.5) }, // cambridge
  { name: 'Church Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1852, -1702, -1874.2, -1709.2, -1916.8, -1721.7, -1970.2, -1709.1) }, // cambridge
  { name: 'Cleveland Street', type: 'street', pts: L(-1451, -1442.1, -1487, -1466.6) }, // cambridge
  { name: 'Colerain Street', type: 'street', pts: L(-2869.2, -926.2, -2836.6, -980.3) }, // allston_n
  { name: 'Concord Avenue', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1964.1, -1947.1, -1945.9, -1925.7) }, // cambridge
  { name: 'Coolidge Avenue', type: 'street', pts: L(-2750.8, -1946.8, -2805.7, -1786.5, -2839.6, -1712.1, -2974.7, -1546.2, -2993.1, -1534.8, -3015.7, -1530.6, -3099.9, -1530.7) }, // westcam
  { name: 'Coolidge Hill', type: 'street', pts: L(-2792.8, -1823.4, -2766.9, -1817, -2714.8, -1818.8, -2701, -1843.6, -2703.3, -1853.5, -2732.4, -1868.2, -2753.7, -1863.4, -2778.2, -1868.7) }, // westcam
  { name: 'Coolidge Hill', type: 'street', pts: L(-2714.8, -1818.8, -2690.6, -1796.7, -2679.9, -1793.8, -2669, -1797.3, -2651.8, -1815.9) }, // westcam
  { name: 'Coolidge Hill Road', type: 'street', pts: L(-2714.3, -1917.6, -2728.2, -1886.5, -2732.4, -1868.2) }, // westcam
  { name: 'Coolidge Hill Road', type: 'street', pts: L(-2668, -1944, -2693.2, -1915.8, -2700.6, -1913.9, -2719, -1919.6, -2729.9, -1928.1, -2732.2, -1933.1, -2728.8, -1947.3) }, // westcam
  { name: 'Coolidge Road', type: 'street', pts: L(-2637.5, -940.1, -2624.9, -943.1, -2594.2, -960.5, -2537.9, -978.4, -2520.3, -987.1, -2494.3, -1008.6) }, // allston_n
  { name: 'Corporal McTernan Street', type: 'street', pts: L(-1529.3, -885.7, -1489.8, -839.1) }, // cambridge
  { name: 'Cottage Street', type: 'street', pts: L(-1383.3, -934.5, -1472.2, -1032.4) }, // cambridge
  { name: 'Cowperthwaite Street', type: 'street', pts: L(-1809.8, -1362.8, -1714.7, -1305.2, -1694.9, -1301.7) }, // cambridge
  { name: 'Cross Street', type: 'street', pts: L(-1115.8, -809.8, -1148.4, -866.2) }, // cambridge
  { name: 'Cygnet Street', type: 'street', pts: L(-2978.7, -1094.4, -3015.8, -1122.2) }, // allston_n
  { name: 'Dana Street', type: 'street', pts: L(-1451.1, -1419.4, -1520.3, -1311.5) }, // cambridge
  { name: 'DeWolfe Street', type: 'street', pts: L(-1752.7, -1468.8, -1809.8, -1362.8, -1821.1, -1352.5) }, // cambridge
  { name: 'Decatur Street', type: 'street', pts: L(-1390.7, -844, -1431, -892.9) }, // cambridge
  { name: 'Divinity Avenue', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1598.7, -1783, -1604.4, -1936.2) }, // cambridge
  { name: 'Dodge Street', type: 'street', pts: L(-1631.2, -1059.7, -1627.5, -1077.3, -1616.8, -1101.1) }, // cambridge
  { name: 'Dunster Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1843, -1630, -1929.3, -1523.5, -1937, -1511.6, -1966.8, -1480.7, -1976.1, -1442.5) }, // cambridge (meets the square square-on: the old 16 m stub ran in beside JFK Street at 18 degrees and blew the junction box up to a 66 m radius)
  { name: 'Duval Street', type: 'street', pts: L(-2957.2, -1123.2, -2994.7, -1152, -3036.9, -1169.6) }, // allston_n
  { name: 'Easton Street', type: 'street', pts: L(-2508.6, -1035.4, -2635.7, -983.6, -2701.9, -976.6) }, // allston_n
  { name: 'Eliot Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1982.9, -1550.1, -2003.3, -1596, -2007.7, -1614.8, -1975.3, -1646.7, -1946.4, -1655.9) }, // cambridge
  { name: 'Ellery Street', type: 'street', pts: L(-1450.6, -1520.1, -1566.3, -1339.9) }, // cambridge
  { name: 'Elmer Street', type: 'street', pts: L(-1708.5, -1086.9, -1685, -1147.1) }, // cambridge
  { name: 'Emily Street', type: 'street', pts: L(-1381.4, -760, -1415.4, -821.8) }, // cambridge
  { name: 'Eric Road', type: 'street', pts: L(-2790.2, -890.5, -2768.2, -937.8) }, // allston_n
  { name: 'Erie Street', type: 'street', pts: L(-1562, -854.3, -1496.6, -760) }, // cambridge
  { name: 'Everett Street', type: 'street', pts: L(-2714.9, -1320.4, -2731.3, -1246.3, -2866.9, -1029.6, -2878.6, -1019.5, -2877.7, -1012.1, -2917.1, -948.3) }, // allston_n
  { name: 'Fairmont Street', type: 'street', pts: L(-1572, -844.6, -1662.6, -949) }, // cambridge
  { name: 'Farwell Place', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1982.1, -1742.4, -1921.7, -1767.1) }, // cambridge
  { name: 'Felton Street', type: 'street', pts: L(-1546.8, -1678.1, -1560.8, -1639.4, -1582.2, -1610.6) }, // cambridge
  { name: 'Flagg Street', type: 'street', pts: L(-1770, -1239, -1697.1, -1235.2, -1646.8, -1231.6) }, // cambridge
  { name: 'Florence Street', type: 'street', pts: L(-1759.1, -647.1, -1800, -702.2, -1792.2, -725.7) }, // cambridge
  { name: 'Fort Washington Place', type: 'street', pts: L(-1599.8, -602.3, -1583.3, -577.1) }, // cambridge
  { name: 'Foster Place', type: 'street', pts: L(-2287.8, -1918, -2268.5, -1947.9) }, // cambridge
  { name: 'Foster Street', type: 'street', pts: L(-2237.4, -1884.7, -2317.8, -1937.8, -2341.1, -1948) }, // cambridge
  { name: 'Francis Avenue', type: 'street', pts: L(-1495.4, -1785.9, -1493.7, -1946) }, // cambridge
  { name: 'Franklin Street', type: 'street', pts: L(-2716, -904.7, -2697.1, -1002.1, -2688.2, -1021.4, -2669.8, -1041.7, -2548, -1122.7, -2535.5, -1127) }, // allston_n
  { name: 'Franklin Street', type: 'street', pts: L(-1170.8, -858.2, -1224.3, -930.3, -1323, -1039.9, -1445.4, -1158.2, -1521.7, -1217.8, -1527.8, -1222.5, -1642.9, -1285.8) }, // cambridge
  { name: 'Frisbie Place', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1629.8, -1782.1, -1631.5, -1819.7) }, // cambridge
  { name: 'Garden Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1854.6, -1752, -1881, -1782, -1960, -1863, -1990, -1947) }, // fix
  { name: 'Gerry Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2171.1, -1674.6, -2138.4, -1692.1, -2098.7, -1738.9) }, // cambridge
  { name: 'Gibson Street', type: 'street', pts: L(-2433.3, -1900.2, -2414.9, -1947.3) }, // cambridge
  { name: 'Glenwood Avenue', type: 'street', pts: L(-1787.6, -616, -1747, -563.1) }, // cambridge
  { name: 'Goddard Street', type: 'street', pts: L(-2307.1, -904.7, -2344.6, -894.9) }, // allston_n
  { name: 'Gordon Place', type: 'street', pts: L(-1773.4, -666.8, -1808.2, -633.1) }, // cambridge
  { name: 'Gordon Road', type: 'lane', pts: L(-2255.5, -1313, -2214.3, -1268.5, -2159.8, -1223.9) }, // allston_n
  { name: 'Gould Street', type: 'street', pts: L(-2951.6, -1207.2, -2878.4, -1155.6) }, // allston_n
  { name: 'Granite Street', type: 'street', pts: L(-1822.7, -584.5, -1743.7, -473.6, -1736.6, -467.9) }, // cambridge
  { name: 'Grant Street', type: 'street', pts: L(-1690.3, -1338.6, -1790.9, -1397) }, // cambridge
  { name: 'Green Street', type: 'street', pts: L(-1129.5, -872.8, -1199.1, -964, -1307.2, -1079.8, -1407.3, -1174.7, -1495, -1243.2, -1507.6, -1251.4, -1637.4, -1329.1, -1673.9, -1337.3) }, // cambridge
  { name: 'Grove Avenue', type: 'street', pts: L(-1508.4, -625, -1554.9, -573.5) }, // cambridge
  { name: 'Guest Street', type: 'street', pts: L(-3099.4, -925.7, -3052.1, -904.3) }, // allston_n
  { name: 'Hague Street', type: 'street', pts: L(-2167.7, -1116.3, -2172.2, -1076.4) }, // allston_n
  { name: 'Hamilton Street', type: 'street', pts: L(-1500.1, -696.4, -1518, -722.9, -1594.5, -822.3) }, // cambridge
  { name: 'Hancock Street', type: 'street', pts: L(-1525.4, -1179.1, -1442.9, -1260.1) }, // cambridge
  { name: 'Harvard Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1452, -1394, -1540, -1440, -1700, -1533, -1739, -1559) }, // fix
  { name: 'Harvard Way', type: 'lane', pts: L(-2194, -1357, -2161, -1330, -2112, -1300, -2060, -1276, -2002, -1242) }, // fix
  { name: 'Haskell Street', type: 'street', pts: L(-2520.3, -987.1, -2510.4, -969.9, -2499.5, -940, -2492.7, -892) }, // allston_n
  { name: 'Hastings Square', type: 'street', pts: L(-1654.5, -598.3, -1700.2, -544.1) }, // cambridge
  { name: 'Hawthorn Street', type: 'street', pts: L(-2117.9, -1892.1, -2178.4, -1796.2, -2197.6, -1757.9, -2204.5, -1733.5) }, // cambridge
  { name: 'Hayes Street', type: 'street', pts: L(-1589, -1180.1, -1554.8, -1158.9) }, // cambridge
  { name: 'Henry Street', type: 'street', pts: L(-1610.4, -482.4, -1663.9, -492, -1690.4, -530.1, -1729, -584.5) }, // cambridge
  { name: 'Hews Street', type: 'street', pts: L(-1663.8, -1055.7, -1642.7, -1106.1) }, // cambridge
  { name: 'Hilliard Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2090.7, -1732.1, -2050.1, -1753.4, -1995.7, -1773.2) }, // cambridge
  { name: 'Hingham Street', type: 'street', pts: L(-1686.3, -1086.2, -1708.5, -1086.9, -1776.8, -1093.5) }, // cambridge
  { name: 'Holman Street', type: 'street', pts: L(-2577.7, -965.8, -2563.7, -926.1, -2572.6, -888) }, // allston_n
  { name: 'Holmes Street', type: 'street', pts: L(-2631.2, -1104.2, -2604.1, -1153.6) }, // allston_n
  { name: 'Holton Street', type: 'street', pts: L(-2697.1, -1002.1, -2831.8, -1086.6, -2935.2, -1152.2, -2972.6, -1179.9) }, // allston_n
  { name: 'Holyoke Place', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1830.2, -1526.8, -1849.5, -1498.7, -1879.9, -1522.6) }, // cambridge
  { name: 'Holyoke Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1819.1, -1613.8, -1899.7, -1492.5, -1905.4, -1476) }, // cambridge
  { name: 'Hooker Street', type: 'street', pts: L(-2422.4, -904.9, -2367.8, -913.1) }, // allston_n
  { name: 'Hopedale Street', type: 'street', pts: L(-2452.8, -931, -2292.8, -980.1, -2268.5, -985.8) }, // allston_n
  { name: 'Howard Street', type: 'street', pts: L(-1577.3, -988, -1560.4, -1107.9, -1551.5, -1196.8) }, // cambridge
  { name: 'Irving Street', type: 'street', pts: L(-1498.6, -1657.9, -1450.3, -1778.7, -1452, -1787.2, -1450.1, -1815.9, -1451.3, -1925.2) }, // cambridge
  { name: 'Irving Terrace', type: 'street', pts: L(-1554, -1724.7, -1484.8, -1694.5) }, // cambridge
  { name: 'Ivy Lane', type: 'street', pts: L(-2502.9, -1252.1, -2481.3, -1225.6, -2460.9, -1200.2) }, // allston_n
  { name: 'James Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2031.9, -1827.5, -2026, -1834.7, -2027.8, -1868.6) }, // cambridge
  { name: 'Jay Street', type: 'street', pts: L(-1530.4, -995, -1528.1, -1074.1, -1516.5, -1172.3) }, // cambridge
  { name: 'Justinian Way', type: 'street', pts: L(-2857, -1186.5, -2929.5, -1236.6) }, // allston_n
  { name: 'Kelly Road', type: 'street', pts: L(-1577.3, -988, -1558.3, -961.5, -1507.4, -906.4) }, // cambridge
  { name: 'Kenway Street', type: 'street', pts: L(-2412.4, -1947.9, -2377.5, -1933.4) }, // cambridge
  { name: 'Kenwood Street', type: 'street', pts: L(-1643.7, -826.2, -1658.3, -811.1, -1700.6, -766.7) }, // cambridge
  { name: 'Kingsley Street', type: 'street', pts: L(-2458.7, -1096.2, -2537.7, -1119.8) }, // allston_n
  { name: 'Kinnaird Street', type: 'street', pts: L(-1645.5, -1245.3, -1542.6, -1192.3, -1482.6, -1145.9, -1499.3, -1021.6, -1495.7, -1009.9) }, // cambridge
  { name: 'Kirkland Place', type: 'street', pts: L(-1545.4, -1784.4, -1545.7, -1871.4) }, // cambridge
  { name: 'Kirkland Road', type: 'street', pts: L(-1491.4, -1786.1, -1492.2, -1769, -1499.5, -1749.3) }, // cambridge
  { name: 'Kirkland Street', type: 'street', pts: L(-1685.1, -1781.3, -1450.1, -1787.4) }, // cambridge
  { name: 'Kresge Way', type: 'lane', pts: L(-2015.1, -1080.3, -2004.9, -1165.3, -2002.2, -1241.8) }, // allston_n
  { name: 'Landsdowne Street', type: 'street', pts: L(-1104.5, -879.9, -1193.9, -849.5, -1294.8, -806.5) }, // cambridge
  { name: 'Lawrence Street', type: 'street', pts: L(-1456.5, -869.8, -1496.7, -916.2) }, // cambridge
  { name: 'Lincoln Street', type: 'street', pts: L(-3099.8, -1031.6, -2821.1, -904.6) }, // allston_n
  { name: 'Linden Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1785.7, -1591.1, -1822.4, -1520.5) }, // cambridge
  { name: 'Litchfield Street', type: 'street', pts: L(-3082.2, -1023.7, -3003.2, -1140.8, -2927.4, -1239.6, -2924.8, -1262) }, // allston_n
  { name: 'Longfellow Park', type: 'street', pts: L(-2160, -1919.1, -2189.4, -1874.8, -2187.8, -1866, -2179.2, -1868.1, -2149.7, -1912.4) }, // cambridge
  { name: 'Lopez Street', type: 'street', pts: L(-1398.1, -921.8, -1357.6, -873) }, // cambridge
  { name: 'Magazine Street', type: 'street', pts: L(-1278.5, -1109.7, -1413.7, -990.5, -1539.9, -875.7, -1651.5, -764.2, -1801.2, -602.6, -1841.1, -572, -1869, -561) }, // cambridge
  { name: 'Magee Street', type: 'street', pts: L(-1590.6, -1100.1, -1586.1, -1139.1, -1589.3, -1146.5, -1629.5, -1156.6, -1660.1, -1156.7) }, // cambridge
  { name: 'Mansfield Street', type: 'street', pts: L(-2630.1, -903.8, -2645.9, -981.9) }, // allston_n
  { name: 'Mason Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2077.3, -1865.9, -1963.9, -1871.5) }, // cambridge
  { name: 'McDonald Avenue', type: 'street', pts: L(-2718.8, -1300.8, -2639.9, -1280.9) }, // allston_n
  { name: 'Mead Street', type: 'street', pts: L(-2617.5, -1096.8, -2591.7, -1144.6) }, // allston_n
  { name: 'Mill Street', type: 'street', pts: L(-1905.4, -1476, -1787.3, -1403.5) }, // cambridge
  { name: 'Montague Street', type: 'street', pts: L(-1669.5, -1017.1, -1663.8, -1055.7) }, // cambridge
  { name: 'Myrick Street', type: 'street', pts: L(-2601.9, -956.2, -2619.8, -1013.1, -2648.4, -1056.4) }, // allston_n
  { name: 'Newton Street', type: 'street', pts: L(-1654.6, -710.2, -1700.8, -659.4) }, // cambridge
  { name: 'Oxford Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1685.1, -1781.3, -1691.9, -1934.3, -1687.3, -1947.6) }, // cambridge
  { name: 'Pacific Street', type: 'street', pts: L(-1272.9, -760, -1299.5, -813.5, -1349.3, -880.1) }, // cambridge
  { name: 'Palmer Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1906.9, -1718.8, -1893, -1650) }, // cambridge
  { name: 'Pearl Street', type: 'street', pts: L(-1234, -1050.3, -1387.4, -931, -1517.7, -812.5, -1642.3, -683.4, -1779.2, -524.7) }, // cambridge
  { name: 'Perry Street', type: 'street', pts: L(-1464.4, -945.6, -1423.5, -899.6) }, // cambridge
  { name: 'Peters Street', type: 'street', pts: L(-1536.3, -667.6, -1583.3, -616.1) }, // cambridge
  { name: 'Phillips Place', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2029.9, -1930.6, -2046, -1924.4, -2029.5, -1888.6, -2027.8, -1868.6) }, // cambridge
  { name: 'Pilgrim Street', type: 'street', pts: L(-1256.6, -823.7, -1277.3, -854.8, -1278.2, -860.6, -1299, -885.8, -1298.8, -890.2, -1316.8, -909.8) }, // cambridge
  { name: 'Pleasant Place', type: 'street', pts: L(-1495.7, -1009.9, -1461.5, -972.8) }, // cambridge
  { name: 'Pleasant Street', type: 'street', pts: L(-1318.5, -1158, -1403.4, -1087, -1416.3, -1076.8, -1472.2, -1032.4, -1570.5, -943.5, -1724.2, -794.9, -1789.5, -726.7, -1811.5, -722.7, -1848.2, -722.1, -1872.9, -730.3) }, // cambridge
  { name: 'Plympton Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1858.2, -1392.8, -1783, -1514.2, -1739, -1559) }, // cambridge
  { name: 'Prescott Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1660.3, -1508.5, -1614.5, -1640.7) }, // cambridge
  { name: 'Prescott Street', type: 'street', pts: L(-1616.8, -1643.4, -1597.1, -1699.7) }, // cambridge
  { name: 'Prince Street', type: 'street', pts: L(-1603.3, -813.6, -1650.8, -868.3) }, // cambridge
  { name: 'Purrington Street', type: 'street', pts: L(-1131.3, -839.8, -1278.7, -781.5) }, // cambridge
  { name: 'Putnam Avenue', type: 'street', pts: L(-1542.7, -553.7, -1619.6, -666, -1727.6, -798.7, -1734.6, -819.5, -1697.6, -1057.5, -1665.6, -1133.6, -1652.5, -1192.9, -1641.2, -1307.5, -1628.9, -1379.1, -1624.1, -1395.6) }, // cambridge
  { name: 'Quincy Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1700, -1533, -1647, -1678, -1636, -1717, -1611, -1782) }, // fix
  { name: 'Raymond Street', type: 'street', pts: L(-2772.1, -1181.1, -2601.1, -1088) }, // allston_n
  { name: 'Remington Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1609.5, -1478.8, -1625.3, -1448.1, -1648.3, -1430.1) }, // cambridge
  { name: 'Rena Street', type: 'street', pts: L(-2521.8, -1060.1, -2463.2, -1061.8, -2445.4, -1062.6) }, // allston_n
  { name: 'Revere Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2088, -1729.8, -2123.7, -1686.7) }, // cambridge
  { name: 'Riverdale Street', type: 'street', pts: L(-2597.6, -1215.2, -2659.7, -1119.8) }, // allston_n
  { name: 'Riverside Road', type: 'street', pts: L(-1822.7, -584.5, -1827.4, -639.6, -1853.7, -636.7, -1886, -640.7) }, // cambridge
  { name: 'Rockingham Street', type: 'street', pts: L(-1711.6, -560.2, -1761.5, -499.4) }, // cambridge
  { name: 'Rotterdam Street', type: 'street', pts: L(-2301.4, -1010.4, -2297.9, -1023, -2273.9, -1066.6, -2263, -1080.3, -2251.6, -1088.6, -2233.2, -1093.4, -2216.2, -1093.2, -2193.3, -1087.1, -2172.2, -1076.4) }, // allston_n
  { name: 'Royal Street', type: 'street', pts: L(-2596.5, -904.2, -2601.9, -956.2) }, // allston_n
  { name: 'Salem Street', type: 'street', pts: L(-1354.9, -937.8, -1314.2, -971.2) }, // cambridge
  { name: 'Science Drive', type: 'street', pts: L(-2362.9, -1054.4, -2284.3, -1048.2) }, // allston_n
  { name: 'Seattle Street', type: 'street', pts: L(-2307.1, -904.7, -2358.1, -1045.7) }, // allston_n
  { name: 'Sellers Street', type: 'street', pts: L(-1365.7, -1197.6, -1398.3, -1166.7) }, // cambridge
  { name: 'Shady Hill Road', type: 'street', pts: L(-2805.7, -1786.5, -2740.9, -1787.2) }, // westcam
  { name: 'Sibley Court', type: 'street', pts: L(-2332.1, -1915, -2359.8, -1925.3) }, // cambridge
  { name: 'Sidney Place', type: 'street', pts: L(-1186.6, -949.3, -1220, -925) }, // cambridge
  { name: 'Sidney Street', type: 'street', pts: L(-1500.7, -667.6, -1617.8, -537.1, -1656.6, -489.7, -1673.8, -459.3) }, // cambridge
  { name: 'Sidney Street', type: 'street', pts: L(-1385.7, -760, -1312.2, -831.7, -1146.9, -952.7) }, // cambridge
  { name: 'Soden Street', type: 'street', pts: L(-1453.1, -1081.9, -1444.1, -1157) }, // cambridge
  { name: 'South Campus Drive', type: 'street', pts: L(-2408.1, -1228.6, -2446, -1275.1, -2466.8, -1292, -2473, -1290.8, -2502.9, -1252.1, -2547.1, -1199.9, -2549.3, -1191.3) }, // allston_n
  { name: 'South Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1972.4, -1561.1, -1896, -1498) }, // cambridge
  { name: 'South Waverly Street', type: 'street', pts: L(-3093.4, -1086.3, -3036.9, -1169.6) }, // allston_n
  { name: 'Sparks Place', type: 'street', pts: L(-2338, -1899.3, -2367.7, -1910.6) }, // cambridge
  { name: 'Sparks Street', type: 'street', pts: L(-2319.7, -1948, -2354, -1845.7) }, // cambridge
  { name: 'Speedway Avenue', type: 'street', pts: L(-2655.2, -1238.4, -2639.9, -1280.9) }, // allston_n
  { name: 'Speridakis Terrace', type: 'street', pts: L(-1495.2, -834, -1466.9, -798.1) }, // cambridge
  { name: 'St Johns Road', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2046, -1924.4, -2051.5, -1924.6, -2085.9, -1947.8) }, // cambridge
  { name: 'Stadium Road', type: 'street', pts: L(-2269.2, -1073.6, -2274.5, -1078.5, -2294.5, -1146.2) }, // allston_n
  { name: 'Stinson Court', type: 'street', pts: L(-1669.4, -823.1, -1689, -802.9) }, // cambridge
  { name: 'Story Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1978.6, -1732.3, -2060.3, -1706.2) }, // cambridge
  { name: 'Sumner Road', type: 'street', pts: L(-1567.9, -1687.1, -1530.2, -1784.9) }, // cambridge
  { name: 'Surrey Street', type: 'street', pts: L(-1694.9, -1301.7, -1642.4, -1294.4) }, // cambridge
  { name: 'Telford Street', type: 'street', pts: L(-2897.3, -1128.3, -2826.1, -1230.9, -2818.5, -1329.6) }, // allston_n
  { name: 'Travis Street', type: 'street', pts: L(-2447.6, -1172.5, -2463.2, -1061.8) }, // allston_n
  { name: 'Trowbridge Place', type: 'street', pts: L(-1533.9, -1499.7, -1562.4, -1519.8) }, // cambridge
  { name: 'Trowbridge Street', type: 'street', pts: L(-1619.7, -1373.1, -1610.8, -1376.8, -1502.2, -1546.8) }, // cambridge
  { name: 'Tudor Street', type: 'street', pts: L(-1347.5, -803.7, -1383.1, -850.8) }, // cambridge
  { name: 'Tufts Street', type: 'street', pts: L(-1755.1, -651.6, -1714.9, -601) }, // cambridge
  { name: 'University Road', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-2043.6, -1691.9, -2065.9, -1665.1, -2104.7, -1639.7, -2104.5, -1633.1) }, // cambridge
  { name: 'Upton Street', type: 'street', pts: L(-1474.9, -936.1, -1530.2, -995.1) }, // cambridge
  { name: 'Valentine Street', type: 'street', pts: L(-1431.4, -807.1, -1471, -856.6) }, // cambridge
  { name: 'Vassar Street', type: 'street', pts: L(-1514.6, -528.7, -1640.9, -419.1, -1642.4, -378.9) }, // cambridge
  { name: 'Walker Court', type: 'street', pts: L(-1667.3, -1232.9, -1670.9, -1204.6) }, // cambridge
  { name: 'Ware Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1568.4, -1599.3, -1625.2, -1487.8) }, // cambridge
  { name: 'Waterhouse Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1860.1, -1914.5, -1878.2, -1929.9, -1901, -1931.2, -1982, -1922.6) }, // cambridge
  { name: 'Watson Street', type: 'street', pts: L(-1365.4, -949.7, -1324.9, -902.3) }, // cambridge
  { name: 'Waverly Street', type: 'street', pts: L(-2968.5, -1262.5, -3036.9, -1169.6, -3099.9, -1190.9) }, // allston_n
  { name: 'Waverly Street', type: 'street', pts: L(-1500.4, -600.6, -1592.7, -495.6, -1607.7, -482.8, -1646.1, -457.1, -1673.8, -459.3, -1703.6, -464.7, -1732.7, -474.9) }, // cambridge
  { name: 'Weitz Street', type: 'street', pts: L(-2563.1, -1052.1, -2590.4, -1092.8) }, // allston_n
  { name: 'West Sorrento Street', type: 'street', pts: L(-2370.1, -957.8, -2395.1, -1017.2) }, // allston_n
  { name: 'Westford Street', type: 'street', pts: L(-2740.4, -1163.9, -2721.2, -1199.9, -2680, -1178.5, -2696.4, -1139.7) }, // allston_n
  { name: 'Whitney Avenue', type: 'street', pts: L(-1754.9, -728.4, -1709.3, -777.5) }, // cambridge
  { name: 'Willard Street', type: 'street', pts: L(-2196, -1946.5, -2246.4, -1871, -2256.4, -1839.4, -2278.1, -1812.4) }, // cambridge
  { name: 'William Street', type: 'street', pts: L(-1433.6, -1034.8, -1353.5, -959.6) }, // cambridge
  { name: 'Windom Street', type: 'street', pts: L(-2269.9, -903.1, -2301.4, -1010.4) }, // allston_n
  { name: 'Winthrop Street', type: 'street', width: 9, sidewalk: 2.5, parking: false, pts: L(-1879.9, -1522.6, -1986.1, -1645.1) }, // cambridge
  // the Brookline line at Packard's Corner: Babcock St and Fuller St run on south to Freeman St, a back
  // street with no lots of its own (the backs of the avenue's lots face it)
  { name: 'Babcock Street', type: 'street', pts: L(-2296.2, -418.1, -2303.5, -398, -2312, -337.5) }, // brookline
  { name: 'Freeman Street', type: 'street', pts: L(-2312, -337.5, -2376, -332, -2439.5, -336.5, -2530, -341.5, -2620, -349, -2710, -356), noLots: true }, // brookline
  // ... and on east behind the avenue's south side to Amory St's south end, then Ivy St to St Mary's St
  { name: 'Freeman Street', type: 'street', pts: L(-2312, -337.5, -2226, -270, -2099, -189, -1978, -115), noLots: true }, // brookline
  { name: 'Ivy Street', type: 'street', pts: L(-1978, -115, -1900, -82, -1820, -45, -1746, -5), noLots: true }, // brookline
  // Lower Allston: the reference has no streets in the big block between Western Ave, Cambridge St and Soldiers
  // Field Rd (Harvard's Allston land); two cross streets and a back street break it into city blocks
  { name: 'Coolidge Road', type: 'street', pts: L(-2135, -1108.3, -2135, -980, -2135, -881) }, // allston_n
  { name: 'Telford Street', type: 'street', pts: L(-2060, -1090.6, -2060, -980, -2060, -880.5) }, // allston_n
  { name: 'Antwerp Street', type: 'street', pts: L(-2292, -980, -2214, -980, -2135, -980, -2060, -980) }, // allston_n
];
