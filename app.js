const { useState, useEffect, useMemo } = React;

// Supabase 설정
const SUPABASE_URL = 'https://eegvcuqrhudkphfelyas.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVlZ3ZjdXFyaHVka3BoZmVseWFzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY2Njc5NzYsImV4cCI6MjA5MjI0Mzk3Nn0.X7mIpX8QGSkrZO6RhfU7M27W-SSxSQWK5_hsKBlxKeU';
const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const DAYS = [
  { id: 'mon', label: '월요일' },
  { id: 'tue', label: '화요일' },
  { id: 'wed', label: '수요일' },
  { id: 'thu', label: '목요일' },
  { id: 'fri', label: '금요일' },
  { id: 'sat', label: '토요일' },
  { id: 'sun', label: '일요일' },
];

const App = () => {
  const [menus, setMenus] = useState([]);
  const [plan, setPlan] = useState({}); 
  const [deliveryDays, setDeliveryDays] = useState({}); 
  const [planComments, setPlanComments] = useState({}); 
  const [checkedIngredients, setCheckedIngredients] = useState({}); 
  const [hideCompleted, setHideCompleted] = useState(false);
  const [showMenuModal, setShowMenuModal] = useState(null); 
  const [currentUser, setCurrentUser] = useState('아빠');
  const FAMILY_MEMBERS = ['아빠', '엄마', '딸(고2)', '딸(중2)'];

  // 데이터 로드 및 실시간 구독
  useEffect(() => {
    // 1. 초기 메뉴 데이터 로드
    fetch('menu_ingredients.json')
      .then(res => res.json())
      .then(data => setMenus(data.menus));

    // 2. 초기 DB 데이터 로드
    fetchInitialData();

    // 3. 실시간 구독 설정
    const mealPlanSubscription = supabase
      .channel('schema-db-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_plan' }, fetchInitialData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meal_comments' }, fetchInitialData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_checklist' }, fetchInitialData)
      .subscribe();

    return () => {
      supabase.removeChannel(mealPlanSubscription);
    };
  }, []);

  const fetchInitialData = async () => {
    // 식단 로드
    const { data: plans } = await supabase.from('meal_plan').select('*');
    const newPlan = {};
    const newDelivery = {};
    plans?.forEach(p => {
      const [day, slot] = p.id.split('_');
      if (slot) {
        if (!newPlan[day]) newPlan[day] = {};
        newPlan[day][slot] = p.menu_id;
      } else {
        // 하위 호환성 또는 단일 슬롯
        if (!newPlan[day]) newPlan[day] = {};
        newPlan[day]['dinner'] = p.menu_id;
      }
      if (p.is_delivery) newDelivery[day] = true;
    });
    setPlan(newPlan);
    setDeliveryDays(newDelivery);

    // 댓글 로드
    const { data: comments } = await supabase.from('meal_comments').select('*').order('created_at', { ascending: true });
    const commentMap = {};
    comments?.forEach(c => {
      if (!commentMap[c.day_id]) commentMap[c.day_id] = [];
      commentMap[c.day_id].push({ id: c.id, text: c.content, user: c.user_name });
    });
    setPlanComments(commentMap);

    // 체크리스트 로드
    const { data: checks } = await supabase.from('shopping_checklist').select('*');
    const checkMap = {};
    checks?.forEach(c => {
      checkMap[c.ingredient_name] = c.is_checked;
    });
    setCheckedIngredients(checkMap);
  };

  // Derived: All required ingredients
  const shoppingList = useMemo(() => {
    const list = {};
    Object.entries(plan).forEach(([dayId, slots]) => {
      if (deliveryDays[dayId]) return;
      Object.values(slots).forEach(menuId => {
        const menu = menus.find(m => m.id === menuId);
        if (menu) {
          menu.ingredients.forEach(ing => {
            if (!list[ing.name]) {
              list[ing.name] = { ...ing, totalQuantity: [ing.quantity] };
            } else {
              list[ing.name].totalQuantity.push(ing.quantity);
            }
          });
        }
      });
    });
    return Object.values(list);
  }, [plan, menus, deliveryDays]);

  const toggleIngredient = async (name) => {
    const isChecked = !checkedIngredients[name];
    setCheckedIngredients(prev => ({ ...prev, [name]: isChecked }));
    await supabase.from('shopping_checklist').upsert({ ingredient_name: name, is_checked: isChecked });
  };

  const toggleDelivery = async (dayId) => {
    const isDelivery = !deliveryDays[dayId];
    setDeliveryDays(prev => ({ ...prev, [dayId]: isDelivery }));
    // DB 업데이트 (단순화를 위해 mon_delivery 같은 ID 사용 가능하지만 여기서는 meal_plan 테이블에 저장)
    await supabase.from('meal_plan').upsert({ id: dayId, is_delivery: isDelivery });
  };

  const selectMenu = async (dayId, slot, menuId) => {
    const newPlan = { ...plan, [dayId]: { ...(plan[dayId] || {}), [slot]: menuId } };
    setPlan(newPlan);
    setShowMenuModal(null);
    await supabase.from('meal_plan').upsert({ id: `${dayId}_${slot}`, menu_id: menuId });
  };

  const addComment = async (dayId, text) => {
    if (!text.trim()) return;
    await supabase.from('meal_comments').insert({ day_id: dayId, user_name: currentUser, content: text });
    fetchInitialData(); // 즉시 갱신
  };

  return (
    <div className="min-h-screen p-4 md:p-8 max-w-6xl mx-auto">
      {/* User Selector */}
      <div className="flex justify-end mb-4 animate-fade-in">
        <div className="bg-white border border-brand-warm rounded-full px-4 py-2 shadow-sm flex items-center space-x-3">
          <span className="text-xs text-gray-400 font-medium">지금 접속 중:</span>
          <div className="flex space-x-1">
            {FAMILY_MEMBERS.map(member => (
              <button
                key={member}
                onClick={() => setCurrentUser(member)}
                className={`text-[10px] px-2 py-1 rounded-full transition-all ${currentUser === member ? 'bg-brand-dark text-white font-bold scale-110' : 'bg-brand-warm text-brand-dark hover:bg-brand-accent hover:text-white'}`}
              >
                {member}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Header */}
      <header className="text-center mb-12 animate-fade-in">
        <h1 className="font-menu text-4xl md:text-5xl font-bold text-brand-dark mb-2">우리집 식단 매니저</h1>
        <p className="text-brand-accent font-medium tracking-widest uppercase text-sm">Family Meal Planner & Grocery Helper</p>
        <div className="w-24 h-1 bg-brand-accent mx-auto mt-6"></div>
      </header>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* Calendar Section */}
        <section className="lg:col-span-2 space-y-6">
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-brand-warm paper-texture">
            <h2 className="font-menu text-2xl font-bold mb-6 flex items-center">
              <span className="mr-2">📅</span> 이번 주 식단 계획
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {DAYS.map((day) => {
                const dayPlan = plan[day.id] || {};
                const isWeekend = day.id === 'sat' || day.id === 'sun';
                const slots = isWeekend ? ['lunch', 'dinner'] : ['dinner'];
                const isDelivery = deliveryDays[day.id];
                const comments = planComments[day.id] || [];

                return (
                  <div key={day.id} className={`p-4 rounded-xl border transition-all duration-300 flex flex-col ${isDelivery ? 'bg-gray-50 border-dashed border-gray-300' : 'bg-brand-beige border-brand-warm'}`}>
                    <div className="flex justify-between items-center mb-3">
                      <span className="font-bold text-brand-dark">{day.label} {isWeekend && <span className="text-[10px] text-brand-accent ml-1 font-normal">#주말특식</span>}</span>
                      <button 
                        onClick={() => toggleDelivery(day.id)}
                        className={`text-xs px-2 py-1 rounded-full transition-colors ${isDelivery ? 'bg-orange-500 text-white' : 'bg-brand-warm text-brand-dark hover:bg-orange-100'}`}
                      >
                        {isDelivery ? '🚚 배달/외식 중' : '요리하기 싫음!'}
                      </button>
                    </div>
                    
                    {isDelivery ? (
                      <div className="py-8 text-center text-gray-500 italic flex items-center justify-center flex-1">
                        <span className="mr-2 text-xl">🍗</span> 오늘은 맛있는 거 사 먹는 날!
                      </div>
                    ) : (
                      <div className="flex-1 flex flex-col space-y-4">
                        {slots.map(slot => {
                          const menuId = dayPlan[slot];
                          const menu = menus.find(m => m.id === menuId);
                          return (
                            <div key={slot} className="relative">
                              <div className="text-[10px] text-brand-accent font-bold mb-1 uppercase tracking-tighter">
                                {slot === 'lunch' ? '☀️ 점심' : '🌙 저녁'}
                              </div>
                              <div 
                                onClick={() => setShowMenuModal({ dayId: day.id, slot })}
                                className="cursor-pointer group"
                              >
                                {menu ? (
                                  <div className="flex items-center justify-between bg-white/50 p-2 rounded-lg border border-brand-warm/50 hover:border-brand-accent transition-all">
                                    <div className="font-menu text-sm font-bold group-hover:text-brand-accent truncate">
                                      {menu.name}
                                      <span className="ml-1 text-rose-400">♥</span>
                                    </div>
                                    <span className="text-brand-accent text-xs group-hover:translate-x-1 transition-transform">→</span>
                                  </div>
                                ) : (
                                  <div className="py-2 text-center border border-dashed border-brand-warm/80 rounded-lg text-gray-400 text-xs group-hover:border-brand-accent group-hover:text-brand-accent transition-all">
                                    메뉴 선택
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {/* Comments Section */}
                        <div className="mt-auto pt-3 border-t border-brand-warm/50">
                          <div className="max-h-24 overflow-y-auto space-y-1.5 mb-3 pr-1 custom-scrollbar">
                            {comments.map((c) => (
                              <div key={c.id} className="text-[10px] bg-white/50 p-1.5 rounded-lg border border-brand-warm/30 animate-fade-in">
                                <span className="font-bold text-brand-accent mr-1">[{c.user}]</span>
                                <span className={c.text.includes('싫어') ? 'text-red-500' : 'text-gray-600'}>
                                  {c.text}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="flex gap-1.5">
                            <input 
                              type="text" 
                              placeholder="가족 의견..."
                              className="flex-1 text-[10px] p-1.5 rounded-lg border border-brand-warm focus:outline-none focus:border-brand-accent bg-white/30"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && e.target.value.trim()) {
                                  addComment(day.id, e.target.value);
                                  e.target.value = "";
                                }
                              }}
                            />
                            <button 
                              onClick={(e) => {
                                const input = e.target.previousSibling;
                                if (input.value.trim()) {
                                  addComment(day.id, input.value);
                                  input.value = "";
                                }
                              }}
                              className="text-[10px] bg-brand-warm px-2 py-1 rounded-lg hover:bg-brand-accent hover:text-white transition-colors"
                            >
                              전송
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Shopping List Section */}
        <section className="space-y-6">
          <div className="bg-white p-6 rounded-2xl shadow-lg border-t-4 border-brand-accent paper-texture h-fit sticky top-8">
            <div className="flex justify-between items-center mb-6">
              <h2 className="font-menu text-2xl font-bold">🛒 장보기 리스트</h2>
              <div className="flex items-center text-xs space-x-2">
                <span className="text-gray-500">완료 숨기기</span>
                <button 
                  onClick={() => setHideCompleted(!hideCompleted)}
                  className={`w-10 h-5 rounded-full relative transition-colors ${hideCompleted ? 'bg-brand-accent' : 'bg-gray-300'}`}
                >
                  <div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-transform ${hideCompleted ? 'left-6' : 'left-1'}`}></div>
                </button>
              </div>
            </div>

            {shoppingList.length === 0 ? (
              <div className="py-12 text-center text-gray-400">
                <div className="text-4xl mb-4">🧺</div>
                식단을 짜면 장보기 리스트가<br/>자동으로 생성됩니다!
              </div>
            ) : (
              <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
                {shoppingList
                  .filter(ing => !hideCompleted || !checkedIngredients[ing.name])
                  .map((ing, idx) => (
                  <div 
                    key={idx}
                    onClick={() => toggleIngredient(ing.name)}
                    className={`flex items-center p-3 rounded-lg border cursor-pointer transition-all ${checkedIngredients[ing.name] ? 'bg-gray-50 border-gray-200' : 'bg-white border-brand-warm hover:shadow-md'}`}
                  >
                    <div className={`w-5 h-5 rounded border flex items-center justify-center mr-3 ${checkedIngredients[ing.name] ? 'bg-brand-accent border-brand-accent' : 'border-gray-300'}`}>
                      {checkedIngredients[ing.name] && <span className="text-white text-xs">✓</span>}
                    </div>
                    <div className="flex-1">
                      <div className={`font-medium ${checkedIngredients[ing.name] ? 'checked-item' : 'text-brand-dark'}`}>
                        {ing.name}
                      </div>
                      <div className="text-[10px] text-brand-accent bg-brand-warm inline-block px-1.5 py-0.5 rounded mt-1 uppercase">
                        {ing.category}
                      </div>
                    </div>
                    <div className={`text-sm ${checkedIngredients[ing.name] ? 'text-gray-400' : 'text-brand-dark font-bold'}`}>
                      {ing.totalQuantity.length > 1 ? `x${ing.totalQuantity.length}` : ing.quantity}
                    </div>
                  </div>
                ))}
              </div>
            )}
            
            {shoppingList.length > 0 && (
              <div className="mt-8 pt-6 border-t border-brand-warm text-center">
                <button className="bg-brand-dark text-white px-6 py-3 rounded-full font-bold shadow-md hover:bg-black transition-colors w-full">
                  장보기 리스트 공유하기
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Menu Selection Modal */}
      {showMenuModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-fade-in">
            <div className="p-6 border-b border-brand-warm flex justify-between items-center bg-brand-beige">
              <h3 className="font-menu text-xl font-bold">메뉴 선택 - {DAYS.find(d => d.id === showMenuModal.dayId)?.label} ({showMenuModal.slot === 'lunch' ? '점심' : '저녁'})</h3>
              <button onClick={() => setShowMenuModal(null)} className="text-gray-400 hover:text-brand-dark">✕</button>
            </div>
            <div className="p-4 max-h-[60vh] overflow-y-auto grid grid-cols-2 gap-3">
              {menus.map(menu => (
                <button
                  key={menu.id}
                  onClick={() => selectMenu(showMenuModal.dayId, showMenuModal.slot, menu.id)}
                  className="text-left p-3 rounded-xl border border-brand-warm hover:border-brand-accent hover:bg-brand-beige transition-all group"
                >
                  <div className="font-bold text-brand-dark group-hover:text-brand-accent">{menu.name}</div>
                  <div className="text-[10px] text-gray-400 mt-1 truncate">
                    {menu.ingredients.map(i => i.name).join(', ')}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="mt-20 py-8 text-center text-gray-400 text-xs border-t border-brand-warm">
        &copy; 2026 우리집 식단 매니저. All rights reserved. 
        <div className="mt-2 text-rose-300">♥ 고2, 중2 딸들을 위해 아빠가 만든 앱</div>
      </footer>
    </div>
  );
};

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<App />);
