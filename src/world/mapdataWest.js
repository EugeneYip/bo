// =============================================================================
//  WESTWARD EXTENSION: local streets of Allston, BU, Longwood and Mission Hill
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
  { name: 'Bay State Road', type: 'street', pts: L(-1743.3, -217.4, -1765.5, -191.9, -1780.3, -198.3, -1787.2, -195.8) }, // allston
  { name: 'Bay State Road', type: 'street', pts: L(-1741.1, -217, -1696.7, -193.2, -1691.5, -182.8, -1637.4, -183.7, -1624.1, -175.8, -1614.4, -161.6, -1604.7, -161.3, -1514.1, -165.4, -1472, -173) }, // bu_north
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
  { name: 'Fuller Street', type: 'street', pts: L(-2454.8, -437.1, -2474.4, -471.5) }, // allston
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
  { name: 'North Harvard Street', type: 'street', pts: L(-2439.1, -904.9, -2428.2, -837) }, // allston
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
