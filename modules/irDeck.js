// IR-DECK(디자인) 진행일 저장. 진행한 경영체는 세부 청구내역 '2. 컨설팅' 탭 O열로 청구된다.
import { supabase } from '../lib/supabase';
import { readPseudoData, writePseudoData } from './pseudoApi';

const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '');

/** day: 'YYYY-MM-DD' 또는 null(진행 안 함으로 되돌리기) */
export async function setIrDeck(session, companyId, day) {
  const value = day ? String(day) : null;
  if (value !== null && !isDay(value)) throw new Error('진행일을 확인해 주세요.');
  if (session?.pseudoMode) {
    const data = readPseudoData();
    const company = (data.companies || []).find(item => item.id === companyId);
    if (!company) throw new Error('경영체를 찾지 못했어요.');
    company.ir_deck_on = value; company.updated_at = new Date().toISOString();
    writePseudoData(data);
    return value;
  }
  const { data, error } = await supabase.rpc('set_company_ir_deck', { target: companyId, done_on: value });
  if (error) throw new Error(error.message || 'IR-DECK 진행을 저장하지 못했어요.');
  return data ?? value;
}
