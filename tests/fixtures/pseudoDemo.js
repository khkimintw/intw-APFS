// 테스트 전용: 가상 화면 더미(예시) 데이터를 가상 저장소에 넣는다. 데이터 자체는 modules/pseudoDemo.js(관리자 '더미 데이터 다시 넣기'와 같음).
import { demoData } from '../../modules/pseudoDemo.js';
export { makeDemoSeed, addDemoOutreach, demoApiKeys, demoData } from '../../modules/pseudoDemo.js';

export const PSEUDO_KEY = 'apfs-pseudo-v1';
export function loadPseudoDemo(store, options) {
  store.set(PSEUDO_KEY, JSON.stringify(demoData(options)));
}
