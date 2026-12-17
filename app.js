import {mountGuide} from './guide.js';
mountGuide();
const files=document.querySelector('#files');
document.querySelector('.utilities').append(document.querySelector('.guide-trigger'));
document.addEventListener('click',event=>{
  if(!files.contains(event.target)||event.target.closest('button,a'))files.open=false;
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && files.open){
    files.open=false;
    files.querySelector('summary').focus();
  }
});
const routes = {
  home: {
    title: 'Обзор',
    description: 'Ближайшие цели, запасы и боевой резерв по данным в этом браузере.',
    load: () => import('./dashboard.js').then(module => root=>module.renderDashboard(root))
  },
  scan: {
    title: 'Карта по снимку',
    description: 'Проверь расположение построек перед добавлением в черновик.',
    load: () => import('./sync.js').then(module => root=>module.renderSync(root,'scan'))
  },
  base: {
    title: 'План базы',
    description: 'Расставь постройки, выбери рецепты и собери рабочий состав.',
    load: () => import('./base.js').then(module => module.renderBase)
  },
  roster: {
    title: 'Анимо',
    description: 'Собери свою коллекцию и выбери, кого оставить для боя и кому поручить работу на базе.',
    load: () => import('./roster.js').then(module => module.renderRoster)
  },
  plan: {
    title: 'План по скриншотам',
    description: 'Загрузи снимки или видео бокса и склада, проверь совпадения и получи план развития базы и боевой отряд.',
    load: () => import('./sync.js').then(module => root=>module.renderSync(root,true))
  },
  sync: {
    title: 'Импорт данных',
    description: 'Загрузи файл, вставь код схемы или распознай скриншот. До сохранения можно проверить изменения. Всё обрабатывается в браузере.',
    load: () => import('./sync.js').then(module => module.renderSync)
  },
  analytics: {
    title: 'Аналитика базы',
    description: 'Проверь выпуск и запасы, сравни рецепты и спланируй следующий уровень.',
    load: () => import('./analytics.js').then(module => module.renderAnalytics)
  },
  progression: {
    title: 'Развитие базы',
    description: 'Сверь запасы с требованиями уровня и рассчитай, сколько материалов ещё нужно произвести.',
    load: () => import('./progression.js').then(module => module.renderProgression)
  }
};

let activeView;
async function openView() {
  const [name, query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  const key = Object.hasOwn(routes, name) ? name : 'home';
  const route = routes[key];
  // Start cold downloads alongside the route and catalog, only on explicit
  // video entry. The importers share these promises and handle failures.
  if(!navigator.connection?.saveData && !['slow-2g','2g'].includes(navigator.connection?.effectiveType)){
    const cards=key==='roster' && params.get('video')==='cards';
    if(cards)import('./ocr-models.js').then(m=>m.models()).catch(()=>{});
    if(cards || (key==='sync' && params.get('video')==='1')){
      import('./portrait-atlas.js').then(m=>m.preparePortraits(cards?'card':'box')).catch(()=>{});
      import('./video-decode.js').catch(()=>{});
    }
  }
  files.open=false;
  document.querySelector('.advice-trigger')?.remove();
  document.querySelector('#file-actions').replaceChildren();
  document.body.dataset.view=key;
  document.querySelector('#files summary').classList.toggle('current',['sync','plan','scan'].includes(key));
  const root = document.createElement('section');
  root.setAttribute('aria-labelledby', 'page-title');
  const view = document.querySelector('#view');
  activeView = root;
  view.replaceChildren(root);
  view.setAttribute('aria-busy', 'true');
  document.title = route.title + ' · Aniimo';
  document.querySelector('#page-title').textContent = route.title;
  document.querySelector('#page-description').textContent = route.description;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + (key==='analytics'?'base':key)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  try {
    const render = await route.load();
    if (root === activeView) await render(root, {personal: params.get('optimize')==='personal', optimizeRV: params.get('optimize')==='rv', productName: params.get('product') || undefined, facilityId: params.get('facility') || undefined, recipeId: params.get('recipe') || undefined, rv: params.get('rv') || undefined, targetRV:params.get('target') || undefined});
  } catch (error) {
    if (root === activeView) {
      root.textContent = 'Не удалось открыть раздел. Обнови страницу, чтобы повторить загрузку.';
      root.setAttribute('role', 'alert');
    }
    console.error('Ошибка загрузки раздела', key, error);
  } finally {
    if (root === activeView) view.setAttribute('aria-busy', 'false');
  }
}
window.addEventListener('aniimo-plan-product', ({detail}) => {
  if (typeof detail?.name !== 'string' || !detail.name.trim()) return;
  const params = new URLSearchParams({product: detail.name});
  if (detail.recipeId) params.set('recipe', detail.recipeId);
  if (detail.rv) params.set('rv', detail.rv);
  location.hash = 'progression?' + params;
});
document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  document.querySelector('#workspace').focus();
});
window.addEventListener('hashchange', () => {
  openView();
  document.querySelector('#workspace').focus({preventScroll:true});
  window.scrollTo(0, 0);
});
openView();
