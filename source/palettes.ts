// Scientific LUT provenance, rounding, and licenses: THIRD-PARTY-NOTICES.txt.
// Packed RGB retains every sample; paletteRGBA adds opaque alpha at load time.
export function paletteRGBA(rgb: string): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    for (let c = 0; c < 3; c++) {
      rgba[i * 4 + c] = parseInt(rgb.slice(i * 6 + c * 2, i * 6 + c * 2 + 2), 16);
    }
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

function paletteFromStops(stops: readonly string[]): Uint8ClampedArray {
  const colors = stops.map((stop) => [0, 2, 4].map((at) => parseInt(stop.slice(at, at + 2), 16)));
  const rgba = new Uint8ClampedArray(256 * 4);
  for (let index = 0; index < 256; index++) {
    const at = (index / 255) * (colors.length - 1);
    const lower = Math.min(colors.length - 2, Math.floor(at));
    const fraction = at - lower;
    for (let channel = 0; channel < 3; channel++) {
      const left = colors[lower][channel],
        right = colors[lower + 1][channel];
      rgba[index * 4 + channel] = Math.round(left + fraction * (right - left));
    }
    rgba[index * 4 + 3] = 255;
  }
  return rgba;
}

export const fieldPalettes: readonly {
  id: string;
  name: string;
  kind: 'sequential' | 'diverging' | 'cyclic';
  rgba: Uint8ClampedArray;
}[] = [
  {
    id: 'viridis',
    name: 'Viridis',
    kind: 'sequential',
    rgba: paletteRGBA(
      '44015444025645045745055946075a46085c460a5d460b5e470d60470e61471063471164471365481467481668481769' +
        '48186a481a6c481b6d481c6e481d6f481f70482071482173482374482475482576482677482878482979472a7a472c7a' +
        '472d7b472e7c472f7d46307e46327e46337f463480453581453781453882443983443a83443b84433d84433e85423f85' +
        '4240864241864142874144874045884046883f47883f48893e49893e4a893e4c8a3d4d8a3d4e8a3c4f8a3c508b3b518b' +
        '3b528b3a538b3a548c39558c39568c38588c38598c375a8c375b8d365c8d365d8d355e8d355f8d34608d34618d33628d' +
        '33638d32648e32658e31668e31678e31688e30698e306a8e2f6b8e2f6c8e2e6d8e2e6e8e2e6f8e2d708e2d718e2c718e' +
        '2c728e2c738e2b748e2b758e2a768e2a778e2a788e29798e297a8e297b8e287c8e287d8e277e8e277f8e27808e26818e' +
        '26828e26828e25838e25848e25858e24868e24878e23888e23898e238a8d228b8d228c8d228d8d218e8d218f8d21908d' +
        '21918c20928c20928c20938c1f948c1f958b1f968b1f978b1f988b1f998a1f9a8a1e9b8a1e9c891e9d891f9e891f9f88' +
        '1fa0881fa1881fa1871fa28720a38620a48621a58521a68522a78522a88423a98324aa8325ab8225ac8226ad8127ad81' +
        '28ae8029af7f2ab07f2cb17e2db27d2eb37c2fb47c31b57b32b67a34b67935b77937b87838b9773aba763bbb753dbc74' +
        '3fbc7340bd7242be7144bf7046c06f48c16e4ac16d4cc26c4ec36b50c46a52c56954c56856c66758c7655ac8645cc863' +
        '5ec96260ca6063cb5f65cb5e67cc5c69cd5b6ccd5a6ece5870cf5773d05675d05477d1537ad1517cd2507fd34e81d34d' +
        '84d44b86d54989d5488bd6468ed64590d74393d74195d84098d83e9bd93c9dd93ba0da39a2da37a5db36a8db34aadc32' +
        'addc30b0dd2fb2dd2db5de2bb8de29bade28bddf26c0df25c2df23c5e021c8e020cae11fcde11dd0e11cd2e21bd5e21a' +
        'd8e219dae319dde318dfe318e2e418e5e419e7e419eae51aece51befe51cf1e51df4e61ef6e620f8e621fbe723fde725',
    ),
  },
  {
    id: 'magma',
    name: 'Magma',
    kind: 'sequential',
    rgba: paletteRGBA(
      '00000401000501010601010802010902020b02020d03030f03031204041405041606051806051a07061c08071e090720' +
        '0a08220b09240c09260d0a290e0b2b100b2d110c2f120d31130d34140e36150e38160f3b180f3d19103f1a10421c1044' +
        '1d11471e114920114b21114e22115024125325125527125829115a2a115c2c115f2d11612f1163311165331067341069' +
        '36106b38106c390f6e3b0f703d0f713f0f72400f74420f75440f764510774710784910784a10794c117a4e117b4f127b' +
        '51127c52137c54137d56147d57157e59157e5a167e5c167f5d177f5f187f601880621980641a80651a80671b80681c81' +
        '6a1c816b1d816d1d816e1e81701f81721f817320817521817621817822817922827b23827c23827e2482802582812581' +
        '8326818426818627818827818928818b29818c29818e2a81902a81912b81932b80942c80962c80982d80992d809b2e7f' +
        '9c2e7f9e2f7fa02f7fa1307ea3307ea5317ea6317da8327daa337dab337cad347cae347bb0357bb2357bb3367ab5367a' +
        'b73779b83779ba3878bc3978bd3977bf3a77c03a76c23b75c43c75c53c74c73d73c83e73ca3e72cc3f71cd4071cf4070' +
        'd0416fd2426fd3436ed5446dd6456cd8456cd9466bdb476adc4869de4968df4a68e04c67e24d66e34e65e44f64e55064' +
        'e75263e85362e95462ea5661eb5760ec5860ed5a5fee5b5eef5d5ef05f5ef1605df2625df2645cf3655cf4675cf4695c' +
        'f56b5cf66c5cf66e5cf7705cf7725cf8745cf8765cf9785df9795df97b5dfa7d5efa7f5efa815ffb835ffb8560fb8761' +
        'fc8961fc8a62fc8c63fc8e64fc9065fd9266fd9467fd9668fd9869fd9a6afd9b6bfe9d6cfe9f6dfea16efea36ffea571' +
        'fea772fea973feaa74feac76feae77feb078feb27afeb47bfeb67cfeb77efeb97ffebb81febd82febf84fec185fec287' +
        'fec488fec68afec88cfeca8dfecc8ffecd90fecf92fed194fed395fed597fed799fed89afdda9cfddc9efddea0fde0a1' +
        'fde2a3fde3a5fde5a7fde7a9fde9aafdebacfcecaefceeb0fcf0b2fcf2b4fcf4b6fcf6b8fcf7b9fcf9bbfcfbbdfcfdbf',
    ),
  },
  {
    id: 'inferno',
    name: 'Inferno',
    kind: 'sequential',
    rgba: paletteRGBA(
      '00000401000501010601010802010a02020c02020e03021004031204031405041706041907051b08051d09061f0a0722' +
        '0b07240c08260d08290e092b10092d110a30120a32140b34150b37160b39180c3c190c3e1b0c411c0c431e0c451f0c48' +
        '210c4a230c4c240c4f260c51280b53290b552b0b572d0b592f0a5b310a5c320a5e340a5f3609613809623909633b0964' +
        '3d09653e0966400a67420a68440a68450a69470b6a490b6a4a0c6b4c0c6b4d0d6c4f0d6c510e6c520e6d540f6d550f6d' +
        '57106e59106e5a116e5c126e5d126e5f136e61136e62146e64156e65156e67166e69166e6a176e6c186e6d186e6f196e' +
        '71196e721a6e741a6e751b6e771c6d781c6d7a1d6d7c1d6d7d1e6d7f1e6c801f6c82206c84206b85216b87216b88226a' +
        '8a226a8c23698d23698f24699025689225689326679526679727669827669a28659b29649d29649f2a63a02a63a22b62' +
        'a32c61a52c60a62d60a82e5fa92e5eab2f5ead305dae305cb0315bb1325ab3325ab43359b63458b73557b93556ba3655' +
        'bc3754bd3853bf3952c03a51c13a50c33b4fc43c4ec63d4dc73e4cc83f4bca404acb4149cc4248ce4347cf4446d04545' +
        'd24644d34743d44842d54a41d74b3fd84c3ed94d3dda4e3cdb503bdd513ade5238df5337e05536e15635e25734e35933' +
        'e45a31e55c30e65d2fe75e2ee8602de9612bea632aeb6429eb6628ec6726ed6925ee6a24ef6c23ef6e21f06f20f1711f' +
        'f1731df2741cf3761bf37819f47918f57b17f57d15f67e14f68013f78212f78410f8850ff8870ef8890cf98b0bf98c0a' +
        'f98e09fa9008fa9207fa9407fb9606fb9706fb9906fb9b06fb9d07fc9f07fca108fca309fca50afca60cfca80dfcaa0f' +
        'fcac11fcae12fcb014fcb216fcb418fbb61afbb81dfbba1ffbbc21fbbe23fac026fac228fac42afac62df9c72ff9c932' +
        'f9cb35f8cd37f8cf3af7d13df7d340f6d543f6d746f5d949f5db4cf4dd4ff4df53f4e156f3e35af3e55df2e661f2e865' +
        'f2ea69f1ec6df1ed71f1ef75f1f179f2f27df2f482f3f586f3f68af4f88ef5f992f6fa96f8fb9af9fc9dfafda1fcffa4',
    ),
  },
  {
    id: 'plasma',
    name: 'Plasma',
    kind: 'sequential',
    rgba: paletteRGBA(
      '0d088710078813078916078a19068c1b068d1d068e20068f2206902406912605912805922a05932c05942e05952f0596' +
        '31059733059735049837049938049a3a049a3c049b3e049c3f049c41049d43039e44039e46039f48039f4903a04b03a1' +
        '4c02a14e02a25002a25102a35302a35502a45601a45801a45901a55b01a55c01a65e01a66001a66100a76300a76400a7' +
        '6600a76700a86900a86a00a86c00a86e00a86f00a87100a87201a87401a87501a87701a87801a87a02a87b02a87d03a8' +
        '7e03a88004a88104a78305a78405a78606a68707a68808a68a09a58b0aa58d0ba58e0ca48f0da4910ea3920fa39410a2' +
        '9511a19613a19814a099159f9a169f9c179e9d189d9e199da01a9ca11b9ba21d9aa31e9aa51f99a62098a72197a82296' +
        'aa2395ab2494ac2694ad2793ae2892b02991b12a90b22b8fb32c8eb42e8db52f8cb6308bb7318ab83289ba3388bb3488' +
        'bc3587bd3786be3885bf3984c03a83c13b82c23c81c33d80c43e7fc5407ec6417dc7427cc8437bc9447aca457acb4679' +
        'cc4778cc4977cd4a76ce4b75cf4c74d04d73d14e72d24f71d35171d45270d5536fd5546ed6556dd7566cd8576bd9586a' +
        'da5a6ada5b69db5c68dc5d67dd5e66de5f65de6164df6263e06363e16462e26561e26660e3685fe4695ee56a5de56b5d' +
        'e66c5ce76e5be76f5ae87059e97158e97257ea7457eb7556eb7655ec7754ed7953ed7a52ee7b51ef7c51ef7e50f07f4f' +
        'f0804ef1814df1834cf2844bf3854bf3874af48849f48948f58b47f58c46f68d45f68f44f79044f79143f79342f89441' +
        'f89540f9973ff9983ef99a3efa9b3dfa9c3cfa9e3bfb9f3afba139fba238fca338fca537fca636fca835fca934fdab33' +
        'fdac33fdae32fdaf31fdb130fdb22ffdb42ffdb52efeb72dfeb82cfeba2cfebb2bfebd2afebe2afec029fdc229fdc328' +
        'fdc527fdc627fdc827fdca26fdcb26fccd25fcce25fcd025fcd225fbd324fbd524fbd724fad824fada24f9dc24f9dd25' +
        'f8df25f8e125f7e225f7e425f6e626f6e826f5e926f5eb27f4ed27f3ee27f3f027f2f227f1f426f1f525f0f724f0f921',
    ),
  },
  {
    id: 'cividis',
    name: 'Cividis',
    kind: 'sequential',
    rgba: paletteRGBA(
      '00224e00234f00245100255300255400265600275800285900285b00295d002a5f002a61002b62002c64002c66002d68' +
        '002e6a002e6c002f6d00306f0030700031700031710132710533710833700c34700f357012357014367016377018376f' +
        '1a386f1c396f1e3a6f203a6f213b6e233c6e243c6e263d6e273e6e293f6e2a3f6d2b406d2d416d2e416d2f426d31436d' +
        '32436d33446d34456c35456c36466c38476c39486c3a486c3b496c3c4a6c3d4a6c3e4b6c3f4c6c404c6c414d6c424e6c' +
        '434e6c444f6c45506c46516c47516c48526c49536c4a536c4b546c4c556c4d556c4e566c4f576c50576c51586d52596d' +
        '535a6d545a6d555b6d555c6d565c6d575d6d585e6d595e6e5a5f6e5b606e5c616e5d616e5e626e5e636f5f636f60646f' +
        '61656f62656f636670646770656870656870666970676a71686a71696b716a6c716b6d726c6d726c6e726d6f726e6f73' +
        '6f70737071737172747272747273747374757474757575757676767777767777777878777979777a7a787b7a787c7b78' +
        '7d7c787e7c787e7d787f7e78807f78817f788280798381798482798582798683798784788885788985788a86788b8778' +
        '8c88788d88788e89788f8a78908b78918b78928c78928d78938e78948e77958f779690779791779892779992779a9376' +
        '9b94769c95769d95769e96769f9775a09875a19975a29975a39a74a49b74a59c74a69c74a79d73a89e73a99f73aaa073' +
        'aba072aca172ada272aea371afa471b0a571b1a570b3a670b4a76fb5a86fb6a96fb7a96eb8aa6eb9ab6dbaac6dbbad6d' +
        'bcae6cbdae6cbeaf6bbfb06bc0b16ac1b26ac2b369c3b369c4b468c5b568c6b667c7b767c8b866c9b965cbb965ccba64' +
        'cdbb63cebc63cfbd62d0be62d1bf61d2c060d3c05fd4c15fd5c25ed6c35dd7c45cd9c55cdac65bdbc75adcc859ddc858' +
        'dec958dfca57e0cb56e1cc55e2cd54e4ce53e5cf52e6d051e7d150e8d24fe9d34eead34cebd44bedd54aeed649efd748' +
        'f0d846f1d945f2da44f3db42f5dc41f6dd3ff7de3ef8df3cf9e03afbe138fce236fde334fee434fee535fee636fee838',
    ),
  },
  {
    id: 'batlow',
    name: 'Batlow',
    kind: 'sequential',
    rgba: paletteRGBA(
      '011959021b59031c5a041e5a051f5a06215b07225b07245b08255b09275c0a285c0a2a5c0b2b5c0b2d5d0c2e5d0c2f5d' +
        '0d315d0d325e0d335e0e355e0e365e0e375e0f385f0f395f0f3b5f0f3c5f103d5f103e5f103f60104060114160114260' +
        '114360114460124561124661124761124861134961134a61134b61144c62144d62144e62154f62154f62165062165162' +
        '1752621753621854621855621956621957621a57621b58621b59621c5a621d5b621e5c621e5d621f5d61205e61215f61' +
        '22606123606024616025626026635f27635f28645f2a655e2b655e2c665d2d675d2f675c30685c31695b33695a346a5a' +
        '356a59376b58386c583a6c573b6d563c6d563e6e553f6e54416f53426f5244705245705147715048714f4a724e4c724d' +
        '4d734d4f734c50744b52744a5375495575485776475876465a77455b77455d78445f7843607942627941637a40657a3f' +
        '677b3e687b3e6a7b3d6c7c3c6d7c3b6f7d3a717d39737e38747e38767f37787f367980357b80347d81347f8133818232' +
        '82823184833186833088842f8a842f8c852e8e852e8f862d91862d93872c95872c97882c99882c9b892b9d892b9f892b' +
        'a18a2ba38a2ca58b2ca78b2ca98c2cab8c2dad8c2daf8d2eb18d2fb38e2fb58e30b78e31b98f32bb8f33bd8f34be9035' +
        'c09036c29037c49138c6913ac8913bca923ccb923ecd923fcf9340d19342d29343d49445d69446d89448d9954adb954b' +
        'dd954dde964fe09651e19752e39754e49756e69858e7985ae9995cea995eeb9a60ed9a62ee9b64ef9b67f09c69f19d6b' +
        'f29d6df39e70f49f72f59f74f6a077f7a179f8a17bf8a27ef9a380f9a382faa485faa587fba689fba68cfca78efca890' +
        'fca993fca995fdaa97fdab9afdac9cfdac9efdada0fdaea2fdafa5fdafa7fdb0a9fdb1abfdb2adfdb2affdb3b1fdb4b4' +
        'fdb4b6fdb5b8fdb6bafdb7bcfdb7befdb8c0fdb9c2fdbac4fdbac7fdbbc9fdbccbfdbccdfcbdcffcbed1fcbfd3fcbfd6' +
        'fcc0d8fcc1dafcc2dcfcc3dffcc3e1fcc4e3fcc5e5fbc6e8fbc6eafbc7ecfbc8effbc9f1fbcaf3fbcaf6facbf8faccfa',
    ),
  },
  {
    id: 'berlin',
    name: 'Berlin',
    kind: 'diverging',
    rgba: paletteRGBA(
      '9eb0ff9cb0fe9ab0fd98affc95affb93affa91aef98eaef78caef68aaef587adf485adf382adf280acf17eacf07bacee' +
        '79abed76abec74aaeb71aae96fa9e86ca9e66aa8e567a8e365a7e262a6e060a5df5da5dd5ba4db58a3d956a2d754a0d5' +
        '519fd34f9ed14d9dcf4b9bcd489aca4698c84497c64395c34194c13f92be3e90bc3c8eb93b8db7398bb43889b23787af' +
        '3685ad3584aa3382a83280a6327ea3317ca1307a9e2f789c2e76992d75972c73942c71922b6f8f2a6d8d296b8b296988' +
        '28688627668327648126627f25607c245e7a245d78235b7522597322577121556e20546c20526a1f50681e4e651e4d63' +
        '1d4b611c495f1c475c1b465a1a44581a4256194153193f51183d4f173c4d173a4b163849163747153544153342143240' +
        '14303e132f3c132d3a122c38122a3612293411273211263011242e11232c11212a112028101f26101d25101c23111b21' +
        '111a2011191e11181c11161b111519111418111317121215121214131112141011140f10150e0e160e0d170d0b180c0a' +
        '190c091a0c081b0b071c0b061d0b051e0b04200b04210b03220c02230c02240c02250c01260d01270d01280d012a0e01' +
        '2b0e012c0e002d0e002f0e00300f00310f00330f00340f003510003710003810003911003b11003c11013e12013f1201' +
        '4112014213014413014514014714014815024a15024b16024d16024f1703501803521804541905561a05571b06591c07' +
        '5b1d085d1e095f1f0a61200b63210c65230e68240f6a25106c27116e2813702a14732b16752d17772f1979301b7b321c' +
        '7d341e803620823722843924863b26883d288a3f2a8c402c8e422e904430924632944834964a36984c399a4d3b9c4f3d' +
        '9e513fa05341a25544a45746a65948a85a4aaa5c4cac5e4fae6051b06253b26455b46658b6685ab86a5cba6b5fbc6d61' +
        'be6f63c07165c27368c4756ac6776cc8796fca7b71cc7d73ce7f76d08178d2837ad5857dd7877fd98982db8b84dd8d86' +
        'df8f89e1918be3938ee59590e79792ea9995ec9b97ee9d9af09f9cf2a19ff4a3a1f6a5a3f9a7a6fba9a8fdababffadad',
    ),
  },
  {
    id: 'blue-sand-rust',
    name: 'Blue–sand–rust',
    kind: 'diverging',
    rgba: paletteFromStops([
      '274271',
      '325282',
      '41618c',
      '607fa2',
      '7c96b1',
      '9aa9b7',
      'b7b9b8',
      'c2afa0',
      'bc9475',
      'b57353',
      'a9593a',
      '964026',
      '792e1c',
    ]),
  },
  {
    // Pale at zero and soft at both ends, so things drawn over it stay readable.
    id: 'blue-cream-orange',
    name: 'Blue–cream–orange',
    kind: 'diverging',
    rgba: paletteFromStops(['3a84cd', '69a8da', '9fcbe6', 'eff2ec', 'f9cfa0', 'f3a067', 'e8683c']),
  },
  {
    // An infrared camera's: cold things blue, warm ones red to yellow, the hottest white.
    id: 'thermal-camera',
    name: 'Thermal camera',
    kind: 'sequential',
    rgba: paletteFromStops([
      '101a4f',
      '27318f',
      '5a2fa3',
      '9c2c93',
      'd23a63',
      'ee6a30',
      'fb9f1e',
      'fdd44a',
      'fffbe0',
    ]),
  },
  {
    // A dusk sky up to a white-hot channel. Its zero is the view's background, so the sky goes on past a grid.
    id: 'storm',
    name: 'Storm',
    kind: 'sequential',
    rgba: paletteFromStops([
      '101725',
      '1f2752',
      '2f3580',
      '4c44b2',
      '7f72e6',
      'a9a0ff',
      'cfd0ff',
      'eef1ff',
      'ffffff',
    ]),
  },
  {
    // Blue-cream-orange for temperatures in °C, whose middle is no zero.
    id: 'cold-warm',
    name: 'Cold to warm',
    kind: 'sequential',
    rgba: paletteFromStops(['3a84cd', '69a8da', '9fcbe6', 'eff2ec', 'f9cfa0', 'f3a067', 'e8683c']),
  },
  {
    // Clear sky to stuffy brown, both light enough for things drawn over them.
    id: 'fresh-stale',
    name: 'Fresh to stale',
    kind: 'sequential',
    rgba: paletteFromStops(['84b7da', 'b2d4e6', 'e6efe8', 'e6d6b0', 'cdb07c']),
  },
  {
    // Dry sand over the comfortable middle to deep water.
    id: 'dry-damp',
    name: 'Dry to damp',
    kind: 'sequential',
    rgba: paletteFromStops(['dba54f', 'ecd6a4', 'f0f1e4', '9ccbd0', '3f8fa8']),
  },
  {
    id: 'frost',
    name: 'Frost',
    kind: 'sequential',
    rgba: paletteFromStops([
      '040a14',
      '0a2036',
      '103f61',
      '19698f',
      '3096b8',
      '63c0d8',
      'a3e2ee',
      'd9f6fb',
      'ffffff',
    ]),
  },
  {
    // Dark water through teal and aqua to warm light, for glowing things.
    id: 'deep-sea',
    name: 'Deep sea',
    kind: 'sequential',
    rgba: paletteFromStops([
      '020812',
      '05253b',
      '07536a',
      '0e8a90',
      '35bfa6',
      '8ce8bd',
      'dcf9cf',
      'fff3cf',
      'ffe2ae',
    ]),
  },
  {
    id: 'gray',
    name: 'Gray',
    kind: 'sequential',
    rgba: paletteRGBA(
      '0000000101010202020303030404040505050606060707070808080909090a0a0a0b0b0b0c0c0c0d0d0d0e0e0e0f0f0f' +
        '1010101111111212121313131414141515151616161717171818181919191a1a1a1b1b1b1c1c1c1d1d1d1e1e1e1f1f1f' +
        '2020202121212222222323232424242525252626262727272828282929292a2a2a2b2b2b2c2c2c2d2d2d2e2e2e2f2f2f' +
        '3030303131313232323333333434343535353636363737373838383939393a3a3a3b3b3b3c3c3c3d3d3d3e3e3e3f3f3f' +
        '4040404141414242424343434444444545454646464747474848484949494a4a4a4b4b4b4c4c4c4d4d4d4e4e4e4f4f4f' +
        '5050505151515252525353535454545555555656565757575858585959595a5a5a5b5b5b5c5c5c5d5d5d5e5e5e5f5f5f' +
        '6060606161616262626363636464646565656666666767676868686969696a6a6a6b6b6b6c6c6c6d6d6d6e6e6e6f6f6f' +
        '7070707171717272727373737474747575757676767777777878787979797a7a7a7b7b7b7c7c7c7d7d7d7e7e7e7f7f7f' +
        '8080808181818282828383838484848585858686868787878888888989898a8a8a8b8b8b8c8c8c8d8d8d8e8e8e8f8f8f' +
        '9090909191919292929393939494949595959696969797979898989999999a9a9a9b9b9b9c9c9c9d9d9d9e9e9e9f9f9f' +
        'a0a0a0a1a1a1a2a2a2a3a3a3a4a4a4a5a5a5a6a6a6a7a7a7a8a8a8a9a9a9aaaaaaabababacacacadadadaeaeaeafafaf' +
        'b0b0b0b1b1b1b2b2b2b3b3b3b4b4b4b5b5b5b6b6b6b7b7b7b8b8b8b9b9b9babababbbbbbbcbcbcbdbdbdbebebebfbfbf' +
        'c0c0c0c1c1c1c2c2c2c3c3c3c4c4c4c5c5c5c6c6c6c7c7c7c8c8c8c9c9c9cacacacbcbcbcccccccdcdcdcecececfcfcf' +
        'd0d0d0d1d1d1d2d2d2d3d3d3d4d4d4d5d5d5d6d6d6d7d7d7d8d8d8d9d9d9dadadadbdbdbdcdcdcdddddddedededfdfdf' +
        'e0e0e0e1e1e1e2e2e2e3e3e3e4e4e4e5e5e5e6e6e6e7e7e7e8e8e8e9e9e9eaeaeaebebebecececedededeeeeeeefefef' +
        'f0f0f0f1f1f1f2f2f2f3f3f3f4f4f4f5f5f5f6f6f6f7f7f7f8f8f8f9f9f9fafafafbfbfbfcfcfcfdfdfdfefefeffffff',
    ),
  },
  {
    id: 'classic',
    name: 'Classic blue amber (artistic)',
    kind: 'sequential',
    rgba: paletteRGBA(
      '141e3c151f3c161f3c17203c18203c18213c19223d1a223d1b233d1c233d1d243d1e243d1f253d1f263d20263d21273d' +
        '22273e23283e24293e25293e262a3e272a3e272b3e282c3e292c3e2a2d3e2b2d3f2c2e3f2d2e3f2e2f3f2e303f2f303f' +
        '30313f31313f32323f33333f3433403534403634403635403736403836403937403a37403b38403c38403d39413d3a41' +
        '3e3a413f3b41403b41413c41423d41433d41443e41453e41453f414640424740424841424941424a42424b42424c4342' +
        '4c44424d44424e45424f4543504643514743524743534843544843544943554a43564a43574b43584b44594c445a4c44' +
        '5b4d445b4e445c4e445d4f445e4f445f5044605144615145625245635245635345645445655445665545675545685645' +
        '6956456a57466a58466b58466c59466d59466e5a466f5b46705b46715c46725c46725d46735e47745e47755f47765f47' +
        '7760477860477961477962477a62477b63477c63487d64487e65487f6548806648816648816748826848836848846948' +
        '856949866a49876a49886b49886c49896c498a6d498b6d498c6e498d6f498e6f4a8f704a90704a90714a91724a92724a' +
        '93734a94734a95744a96744a97754b97764b98764b99774b9a774b9b784b9c794b9d794b9e7a4b9f7a4b9f7b4ba07c4c' +
        'a17c4ca27d4ca37d4ca47e4ca57e4ca67f4ca6804ca7804ca8814ca9814daa824dab834dac834dad844dae844dae854d' +
        'af864db0864db1874db2874eb3884eb4884eb5894eb58a4eb68a4eb78b4eb88b4eb98c4eba8d4ebb8d4fbc8e4fbd8e4f' +
        'bd8f4fbe904fbf904fc0914fc1914fc2924fc3924fc49350c49450c59450c69550c79550c89650c99750ca9750cb9850' +
        'cc9850cc9950cd9a51ce9a51cf9b51d09b51d19c51d29c51d39d51d39e51d49e51d59f51d69f52d7a052d8a152d9a152' +
        'daa252dba252dba352dca452dda452dea552dfa553e0a653e1a653e2a753e2a853e3a853e4a953e5a953e6aa53e7ab53' +
        'e8ab54e9ac54eaac54eaad54ebae54ecae54edaf54eeaf54efb054f0b054f1b155f1b255f2b255f3b355f4b355f5b455',
    ),
  },
  {
    id: 'twilight',
    name: 'Twilight',
    kind: 'cyclic',
    rgba: paletteRGBA(
      'e2d9e2e1d9e2e0d9e2ded9e1ddd9e0dcd9dfdad8dfd8d8ded6d7ddd4d6dcd2d5dbd0d4d9cdd3d8cbd2d7c8d0d6c5cfd5' +
        'c2ced4bfccd3bccbd1b9c9d0b6c8cfb3c6ceb0c5cdadc3cdaac2cca7c0cba4becaa1bdc99ebbc99cb9c899b8c896b6c7' +
        '93b4c691b2c68eb1c58cafc589adc587abc485a9c482a7c380a5c37ea4c37ca2c27aa0c2789ec2769cc1759ac17398c1' +
        '7196c17094c06e92c06d90c06c8ebf6b8cbf698abf6888be6786be6684bd6682bd657fbd647dbc637bbc6379bb6277bb' +
        '6275ba6172ba6170b9606eb8606cb86069b76067b65f65b55f62b45f60b45f5eb35f5bb25f59b15f57b05e54ae5e52ad' +
        '5e4fac5e4dab5e4ba95e48a85e46a65e43a55d41a35d3ea15d3ca05d3a9e5c379c5c359a5b32985b30955a2e935a2b90' +
        '59298e58278b572588572385562182551f7f531e7c521c79511a754f19724e186f4c176b4b166849156447146146145e' +
        '44135a4212574112543f12513d114e3c114b3a114939114637114436114235114034113e33113c32123a311339301437' +
        '3014373113373312373412383511383611393811393a113a3b113b3d113c3f123d41123d43123e4612404813414a1342' +
        '4d14434f14445215455415465716475916485c17495f174a61184b64194b67194c691a4d6c1b4e6f1c4e711d4f741e4f' +
        '761f4f7920507b21507e22508023508325508526508727508a29508c2a508e2c50902e50922f50943150963350983550' +
        '9a37509c39509e3b50a03d50a13f50a34150a54350a64550a84750a94950ab4b50ac4d51ae5051af5251b15452b25652' +
        'b35953b55b53b65d54b75f55b86255b96456ba6657bb6958bc6b59bd6e5abe705bbf725dc0755ec1775fc27a61c27c63' +
        'c37f64c48166c58468c5866ac6896cc68b6ec78e71c89073c89275c99578c9977bca9a7dca9c80cb9f83cca186cca389' +
        'cda68ccda88fceab92cfad96cfaf99d0b29cd1b4a0d1b6a3d2b8a7d3baaad4bdadd5bfb1d6c1b4d7c3b8d8c5bbd8c7be' +
        'd9c9c2dacbc5dbccc8dccecbddd0ceddd1d1ded3d3dfd4d6dfd5d8e0d6dae0d7dbe1d8dde1d8dfe2d9e0e2d9e1e2d9e2',
    ),
  },
];

export function fieldPalette(id: string): (typeof fieldPalettes)[number] {
  const palette = fieldPalettes.find((palette) => palette.id === id);
  if (!palette) {
    throw new Error(`Unknown field palette '${id}'`);
  }
  return palette;
}

export function paletteValidateRange(min: number, max: number): void {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
    throw new Error('Palette range requires finite min < max');
  }
}

// Sequential/cyclic ranges clamp to fixed bounds; cyclic endpoints have identical RGB.
// Berlin always pivots at zero. One-sided bounds extend the normalization domain to
// zero, using only that half of the LUT; the legend still spans the supplied bounds.
// Create once per raster pass to keep lookup and normalization setup outside the pixel loop.
/** A scale's mapping as the view shader applies it (field-webgpu-view.wgsl, v_scale_position). */
export type PaletteMapping = Readonly<{
  mapping: 'linear' | 'log' | 'gamma';
  gamma: number;
  reversed: boolean;
}>;
/** Decades a log scale spans below its larger end where its range reaches zero (the view shader takes it too). */
export const paletteLogDecades = 4;
export function paletteIndexer(
  min: number,
  max: number,
  id: string,
  boost = 0,
  map: PaletteMapping = { mapping: 'linear', gamma: 1, reversed: false },
): (value: number) => number {
  const palette = fieldPalette(id);
  paletteValidateRange(min, max);
  if (!Number.isFinite(boost) || boost < 0 || boost > 1) {
    throw new Error('Palette boost must be finite in [0, 1]');
  }
  if (palette.kind === 'cyclic' && boost !== 0) {
    throw new Error('Cyclic palettes require zero boost');
  }
  // Lift weak magnitudes without changing value bounds; Berlin stretches each side
  // separately so its neutral zero stays fixed. Cache the curve setup for raster loops.
  const k = 10 ** (2 * boost) - 1,
    divisor = Math.asinh(k);
  const stretch = k === 0 ? (p: number): number => p : (p: number): number => Math.asinh(k * p) / divisor;
  const scale = Number.isFinite(max - min) ? 1 : 0.5;
  const lower = min * scale,
    span = max * scale - lower;
  const negative = min < 0,
    positive = max > 0;
  const mapped = (fraction: number): number =>
    map.mapping === 'log'
      ? Math.min(1, Math.max(0, 1 + Math.log10(Math.max(fraction, 1e-30)) / paletteLogDecades))
      : map.mapping === 'gamma'
        ? fraction ** map.gamma
        : fraction;
  const normalize =
    palette.kind === 'diverging'
      ? (value: number): number =>
          value < 0
            ? negative
              ? 0.5 * (1 - stretch(mapped(Math.min(1, value / min))))
              : 0.5
            : positive
              ? 0.5 + 0.5 * stretch(mapped(Math.min(1, value / max)))
              : 0.5
      : (value: number): number =>
          value <= min
            ? 0
            : value >= max
              ? 1
              : map.mapping === 'log' && min > 0
                ? stretch(Math.log(value / min) / Math.log(max / min))
                : stretch(mapped((value * scale - lower) / span));
  return (value: number): number => {
    if (!Number.isFinite(value)) {
      throw new Error('Palette value must be finite');
    }
    const position = normalize(value);
    return Math.max(0, Math.min(255, Math.round((map.reversed ? 1 - position : position) * 255)));
  };
}

export function paletteIndex(value: number, min: number, max: number, paletteId: string, boost = 0): number {
  return paletteIndexer(min, max, paletteId, boost)(value);
}

// Embed verbatim in the standalone HTML; kept in sync by palettes.test.mjs.
export const paletteNotices: string =
  'THIRD-PARTY PALETTE NOTICES\n\nMatplotlib palette data\n-----------------------\nviridis, magma, inferno, plasma, cividis, and twilight were obtained from\nMatplotlib v3.10.7, lib/matplotlib/_cm_listed.py:\nhttps://raw.githubusercontent.com/matplotlib/matplotlib/v3.10.7/lib/matplotlib/_cm_listed.py\nSource SHA-256: ddad3698f5129ceb1792a445371286c08bc9080298e657b3054aea19c9659ef9\nCopyright (c) 2012- Matplotlib Development Team; All Rights Reserved.\nCopyright (c) 2002-2011 John D. Hunter; All Rights Reserved.\n\nChanges: all 256 original rows of each sequential table were converted from\nfloating-point sRGB to byte RGB using floor(255 * channel + 0.5), with opaque\nalpha 255 added. Twilight\'s 510-row periodic table was resampled at phase\n(i / 255) modulo 1 for i=0..255, treating its original rows as samples at\nj / 510. This selects source rows 0,2,...,508,0: 255 periodic intervals and\nan identical first/last RGB for a closed 256-entry LUT. No color stops were\nsubstituted. Lookup, normalization, and CSS preview helpers were added.\n\nThe Matplotlib license follows, reproduced from:\nhttps://raw.githubusercontent.com/matplotlib/matplotlib/v3.10.7/LICENSE/LICENSE\n\nLicense agreement for matplotlib versions 1.3.0 and later\n=========================================================\n\n1. This LICENSE AGREEMENT is between the Matplotlib Development Team\n("MDT"), and the Individual or Organization ("Licensee") accessing and\notherwise using matplotlib software in source or binary form and its\nassociated documentation.\n\n2. Subject to the terms and conditions of this License Agreement, MDT\nhereby grants Licensee a nonexclusive, royalty-free, world-wide license\nto reproduce, analyze, test, perform and/or display publicly, prepare\nderivative works, distribute, and otherwise use matplotlib\nalone or in any derivative version, provided, however, that MDT\'s\nLicense Agreement and MDT\'s notice of copyright, i.e., "Copyright (c)\n2012- Matplotlib Development Team; All Rights Reserved" are retained in\nmatplotlib  alone or in any derivative version prepared by\nLicensee.\n\n3. In the event Licensee prepares a derivative work that is based on or\nincorporates matplotlib or any part thereof, and wants to\nmake the derivative work available to others as provided herein, then\nLicensee hereby agrees to include in any such work a brief summary of\nthe changes made to matplotlib .\n\n4. MDT is making matplotlib available to Licensee on an "AS\nIS" basis.  MDT MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR\nIMPLIED.  BY WAY OF EXAMPLE, BUT NOT LIMITATION, MDT MAKES NO AND\nDISCLAIMS ANY REPRESENTATION OR WARRANTY OF MERCHANTABILITY OR FITNESS\nFOR ANY PARTICULAR PURPOSE OR THAT THE USE OF MATPLOTLIB\nWILL NOT INFRINGE ANY THIRD PARTY RIGHTS.\n\n5. MDT SHALL NOT BE LIABLE TO LICENSEE OR ANY OTHER USERS OF MATPLOTLIB\n FOR ANY INCIDENTAL, SPECIAL, OR CONSEQUENTIAL DAMAGES OR\nLOSS AS A RESULT OF MODIFYING, DISTRIBUTING, OR OTHERWISE USING\nMATPLOTLIB , OR ANY DERIVATIVE THEREOF, EVEN IF ADVISED OF\nTHE POSSIBILITY THEREOF.\n\n6. This License Agreement will automatically terminate upon a material\nbreach of its terms and conditions.\n\n7. Nothing in this License Agreement shall be deemed to create any\nrelationship of agency, partnership, or joint venture between MDT and\nLicensee.  This License Agreement does not grant permission to use MDT\ntrademarks or trade name in a trademark sense to endorse or promote\nproducts or services of Licensee, or any third party.\n\n8. By copying, installing or otherwise using matplotlib ,\nLicensee agrees to be bound by the terms and conditions of this License\nAgreement.\n\nLicense agreement for matplotlib versions prior to 1.3.0\n========================================================\n\n1. This LICENSE AGREEMENT is between John D. Hunter ("JDH"), and the\nIndividual or Organization ("Licensee") accessing and otherwise using\nmatplotlib software in source or binary form and its associated\ndocumentation.\n\n2. Subject to the terms and conditions of this License Agreement, JDH\nhereby grants Licensee a nonexclusive, royalty-free, world-wide license\nto reproduce, analyze, test, perform and/or display publicly, prepare\nderivative works, distribute, and otherwise use matplotlib\nalone or in any derivative version, provided, however, that JDH\'s\nLicense Agreement and JDH\'s notice of copyright, i.e., "Copyright (c)\n2002-2011 John D. Hunter; All Rights Reserved" are retained in\nmatplotlib  alone or in any derivative version prepared by\nLicensee.\n\n3. In the event Licensee prepares a derivative work that is based on or\nincorporates matplotlib  or any part thereof, and wants to\nmake the derivative work available to others as provided herein, then\nLicensee hereby agrees to include in any such work a brief summary of\nthe changes made to matplotlib.\n\n4. JDH is making matplotlib  available to Licensee on an "AS\nIS" basis.  JDH MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR\nIMPLIED.  BY WAY OF EXAMPLE, BUT NOT LIMITATION, JDH MAKES NO AND\nDISCLAIMS ANY REPRESENTATION OR WARRANTY OF MERCHANTABILITY OR FITNESS\nFOR ANY PARTICULAR PURPOSE OR THAT THE USE OF MATPLOTLIB\nWILL NOT INFRINGE ANY THIRD PARTY RIGHTS.\n\n5. JDH SHALL NOT BE LIABLE TO LICENSEE OR ANY OTHER USERS OF MATPLOTLIB\n FOR ANY INCIDENTAL, SPECIAL, OR CONSEQUENTIAL DAMAGES OR\nLOSS AS A RESULT OF MODIFYING, DISTRIBUTING, OR OTHERWISE USING\nMATPLOTLIB , OR ANY DERIVATIVE THEREOF, EVEN IF ADVISED OF\nTHE POSSIBILITY THEREOF.\n\n6. This License Agreement will automatically terminate upon a material\nbreach of its terms and conditions.\n\n7. Nothing in this License Agreement shall be deemed to create any\nrelationship of agency, partnership, or joint venture between JDH and\nLicensee.  This License Agreement does not grant permission to use JDH\ntrademarks or trade name in a trademark sense to endorse or promote\nproducts or services of Licensee, or any third party.\n\n8. By copying, installing or otherwise using matplotlib,\nLicensee agrees to be bound by the terms and conditions of this License\nAgreement.\n\nScientific colour maps: batlow and berlin\n----------------------------------------\nCopyright (c) 2023, Fabio Crameri\nCrameri, F. (2023). Scientific colour maps (8.0.1). Zenodo.\nhttps://doi.org/10.5281/zenodo.8409685\nhttps://www.fabiocrameri.ch/colourmaps/\nOfficial archive: https://zenodo.org/api/records/8409685/files/ScientificColourMaps8.zip/content\nArchive MD5: e63c1d2dbed7eb9c8a177ab8da37365b\nSource files: batlow/batlow.txt and berlin/berlin.txt (all 256 rows each).\nbatlow.txt SHA-256: 918dd393177e126685437f234f4c1f7c8a446437c1c68820f3bc1a8423e91bd1\nberlin.txt SHA-256: d66b056833f3f2ffed2889dc1d1143d23fc404e6c3b53299d3f939c61f557410\n\nChanges: original floating-point sRGB samples converted to byte RGB using\nfloor(255 * channel + 0.5); opaque alpha 255 added. No resampling, reversal,\nor substituted color stops. Berlin scalar normalization always pivots at\nzero: signed ranges use two slopes; one-sided ranges use only the relevant\nhalf, anchored at zero and the outer bound. Zero stays outside a strictly\none-sided legend. Values clamp to the normalization domain extended to zero.\nThese normalization rules do not modify the source color table.\n\nMIT License (transcribed from the archive\'s +LICENCE.pdf; typographic quotes,\nline wrapping, and discretionary word hyphens normalized to plain text)\n\nCopyright (c) 2023, Fabio Crameri\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in\nall copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN\nTHE SOFTWARE.\n\nOriginal ramps\n--------------\nGray is the linear byte ramp RGB(i,i,i), i=0..255.\nClassic blue amber is an original artistic sequential byte-space ramp from\nRGB(20,30,60) to RGB(245,180,85), linearly interpolated and rounded at i/255.\nNo perceptual-uniformity or scientific-palette claim is made for Classic.\nNeither original ramp uses third-party palette data.\n\nStandalone distribution\n-----------------------\nThe paletteNotices string in palettes.ts contains this complete notice text\nfor embedding in the final standalone HTML. Preserve it when distributing.\n';
