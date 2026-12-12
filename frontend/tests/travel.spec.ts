import {test,expect} from '@playwright/test';

test('регистрация, приглашение, синхронизация, бюджет, фильтры, сравнение и мобильная навигация',async({browser,page,baseURL})=>{
  const setup=process.env.ONA_TEST_SETUP;
  if(!setup) throw new Error('Для пустого тестового Compose-проекта укажите ONA_TEST_SETUP');
  await page.goto('/');
  await page.getByLabel('Имя',{exact:true}).fill('Анна');
  await page.getByLabel('Логин',{exact:true}).fill('anna-test');
  await page.getByLabel('Пароль',{exact:true}).fill('test-password-only');
  await page.getByLabel('Код первоначальной настройки').fill(setup);
  await page.getByRole('button',{name:'Создать аккаунт'}).click();
  await expect(page.getByRole('heading',{name:'Куда поедем дальше?'})).toBeVisible();

  await page.getByRole('link',{name:'Настройки',exact:true}).click();
  await page.getByRole('button',{name:'Создать приглашение'}).click();
  await expect(page.getByLabel('Ссылка-приглашение')).toBeVisible();
  const url=await page.getByLabel('Ссылка-приглашение').inputValue();
  const context=await browser.newContext({baseURL,serviceWorkers:'block'});
  const partner=await context.newPage();
  await partner.goto(url);
  await partner.getByLabel('Имя',{exact:true}).fill('Иван');
  await partner.getByLabel('Логин',{exact:true}).fill('ivan-test');
  await partner.getByLabel('Пароль',{exact:true}).fill('test-password-only');
  const websocket=partner.waitForEvent('websocket',{timeout:10000});
  await partner.getByRole('button',{name:'Создать аккаунт'}).click();
  await expect(partner.getByRole('heading',{name:'Куда поедем дальше?'})).toBeVisible();
  await websocket;
  await expect.poll(async()=> (await partner.request.get('/api/v1/users/me')).status()).toBe(200);

  const kyoto={name:'Киото',code:'JP',country:'Япония',lat:35.01,lon:135.76,id:'kyoto'};
  const osaka={name:'Осака',code:'JP',country:'Япония',lat:34.69,lon:135.50,id:'osaka'};
  await page.route('**/api/v1/places/cities?**',route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get('q')==='Мадейра') return route.fulfill({json:[]});
    if(params.get('country')!=='JP') return route.fulfill({status:403});
    return route.fulfill({json:params.get('q')==='Киото'?[kyoto]:[osaka]});
  });
  await page.route('**/api/v1/places/climate',route=>route.fulfill({json:{
    period:'2015–2024',seasons:Array.from({length:12},()=>({quality:'good',temp:22,rain:'60 мм/мес.'})),
  }}));
  await page.goto('/destinations/new');
  await expect(page.getByLabel('Название',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Сохранить направление'}).click();
  await expect(page.getByRole('heading',{name:'Без направления',exact:true})).toBeVisible();

  await page.goto('/destinations/new');
  await page.getByLabel('Страна',{exact:true}).fill('Япония');
  await page.getByRole('button',{name:'Япония',exact:true}).click();
  await page.getByLabel('Город',{exact:true}).fill('Киото');
  await page.getByRole('button',{name:'Киото Япония',exact:true}).click();
  await page.getByLabel('Город',{exact:true}).fill('Осака');
  await page.getByRole('button',{name:'Осака Япония',exact:true}).click();
  await page.getByRole('button',{name:'Посмотреть на карте'}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').locator('.leaflet-marker-icon')).toHaveCount(2);
  await page.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.getByText('Сезонность',{exact:true}).filter({visible:true}).last().click();
  await page.getByRole('combobox',{name:'Место для календаря'}).selectOption('kyoto');
  await page.getByRole('button',{name:'Заполнить месяцы по климату'}).click();
  await expect(page.getByText(/Киото · Open-Meteo/)).toBeVisible();
  await page.getByRole('textbox',{name:'Краткое описание',exact:true}).fill('Прогулки в Киото');
  await page.getByText('Бюджет поездки',{exact:true}).click();
  await page.getByRole('button',{name:'Добавить строку',exact:true}).filter({visible:true}).click();
  await page.getByRole('combobox',{name:'Категория',exact:true}).selectOption('stay');
  await page.getByLabel('Минимум',{exact:true}).fill('10000');
  await page.getByLabel('Максимум',{exact:true}).fill('14000');
  await page.getByRole('button',{name:'Сохранить направление'}).click();
  await expect(page.getByRole('heading',{name:'Киото, Осака',exact:true})).toBeVisible();
  await expect(partner.getByRole('heading',{name:'Киото, Осака',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Бюджет',exact:true}).click();
  await expect(page.getByText(/12\s000\s₽/).first()).toBeVisible();

  await page.getByRole('link',{name:'Редактировать',exact:true}).click();
  await page.getByRole('textbox',{name:'Краткое описание',exact:true}).fill('Храмы и сады Киото');
  await page.getByRole('button',{name:'Сохранить направление'}).click();
  await expect(partner.getByText('Храмы и сады Киото')).toBeVisible();
  await page.goto('/destinations/new');
  await page.getByLabel('Город',{exact:true}).fill('Мадейра');
  await page.getByRole('button',{name:'Добавить «Мадейра»'}).click();
  await page.getByRole('button',{name:'Сохранить направление'}).click();
  await expect(page.getByRole('heading',{name:'Мадейра',exact:true})).toBeVisible();

  const search=partner.getByRole('searchbox',{name:'Поиск направлений'});
  await search.fill('япония');
  await expect(partner.getByRole('heading',{name:'Киото, Осака',exact:true})).toBeVisible();
  await expect(partner.getByRole('heading',{name:'Мадейра',exact:true})).toHaveCount(0);
  await search.clear();
  await partner.getByRole('checkbox',{name:'Сравнить Киото, Осака'}).check();
  await partner.getByRole('checkbox',{name:'Сравнить Мадейра'}).check();
  await partner.getByRole('link',{name:/Сравнение/}).click();
  await expect(partner.getByRole('heading',{name:'Сравнение направлений'})).toBeVisible();
  await expect(partner.getByRole('heading',{name:'Мадейра',exact:true})).toBeVisible();
  await partner.goto('/');
  const kyotoCard=partner.locator('article').filter({has:partner.getByRole('heading',{name:'Киото, Осака',exact:true})});
  await kyotoCard.getByRole('button',{name:'В избранное'}).click();
  await partner.locator('.library-tabs').getByRole('button',{name:'Избранное',exact:true}).click();
  await expect(kyotoCard).toBeVisible();
  await expect(partner.getByRole('heading',{name:'Мадейра',exact:true})).toHaveCount(0);
  await partner.getByRole('link',{name:'Карта мира',exact:true}).click();
  await partner.getByRole('button',{name:'Избранное',exact:true}).click();
  await expect(partner.getByText('Отмечено мест: 2')).toBeVisible();

  await page.getByRole('link',{name:'Редактировать',exact:true}).click();
  await page.getByRole('combobox',{name:'Статус',exact:true}).selectOption('visited');
  await page.getByText('Журнал и фактические расходы',{exact:true}).click();
  await page.getByLabel('Начало поездки').fill('2025-05-01');
  await page.getByLabel('Конец поездки').fill('2025-05-11');
  await page.getByLabel('Фактические расходы за всю поездку, ₽').fill('45000,50');
  await page.getByRole('button',{name:'Сохранить направление'}).click();
  await expect(page.getByRole('heading',{name:'Мадейра',exact:true})).toBeVisible();
  await page.goto('/');
  await page.locator('.library-tabs').getByRole('button',{name:'Посетили',exact:true}).click();
  const visited=page.locator('article').filter({has:page.getByRole('heading',{name:'Мадейра',exact:true})});
  await expect(visited).toContainText(/45\s000,5/);
  await expect(visited).toContainText(/1 мая.*11 мая/);
  await expect(visited.getByRole('checkbox',{name:/Сравнить/})).toHaveCount(0);
  await expect(visited.getByRole('button',{name:'В избранное'})).toHaveCount(0);

  for(const width of [390,360,768]){
    await partner.setViewportSize({width,height:820});
    await partner.goto('/');
    await expect(partner.getByRole('navigation',{name:'Мобильная навигация'})).toBeVisible();
    await expect.poll(()=>partner.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await partner.route('**/api/v1/destinations?**',route=>route.fulfill({status:503,json:{error:'Временная ошибка проверки'}}));
  await partner.reload();
  await expect(partner.getByRole('alert')).toContainText('Временная ошибка проверки');

  await page.goto('/settings');
  await page.getByRole('button',{name:'Выйти из аккаунта'}).click();
  await page.getByLabel('Логин или почта').fill('anna-test');
  await page.getByLabel('Пароль',{exact:true}).fill('test-password-only');
  await page.getByRole('button',{name:'Войти',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Куда поедем дальше?'})).toBeVisible();
  await context.close();
});
