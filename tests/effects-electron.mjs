import { app, dialog } from 'electron'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const profile = process.env.LUMEN_TEST_PROFILE
app.setPath('userData', profile)
app.once('browser-window-created', (_, win) => {
  const page = win.webContents
  page.once('did-finish-load', async () => {
    const read = s => page.executeJavaScript(s, true)
    const q = s => 'document.querySelector(' + JSON.stringify(s) + ')'
    const click = s => read(q(s) + '.click()')
    const wait = async s => {
      for (let i = 0; i < 100; ++i) {
        if (await read('Boolean(' + s + ')')) return
        await delay(50)
      }
      throw Error('Timed out: ' + s)
    }
    const scene = q('.fx-scene')
    const settings = () => read('window.lumen.settings().then(s=>s.effects)')
    const shot = async name => {
      if (process.env.LUMEN_FX_SHOTS) await writeFile(join(process.env.LUMEN_FX_SHOTS, name + '.png'), (await page.capturePage()).resize({width:1050}).toPNG())
    }
    const category = id => click('[data-category="' + id + '"]')
    try {
      await wait(q('[data-audio-drop]'))
      if (process.env.LUMEN_TEST_EFFECTS_RESTART) {
        await wait(scene + '?.width > 0')
        assert.equal((await settings()).presets[0].name, 'Sakura Night')
        console.log('PASS · Effects and presets restored')
        app.quit()
        return
      }
      assert.equal(await read('!!' + scene), false)
      await click('.nav-item[aria-label="Настройки"]')
      await category('effects')
      await delay(450)
      await shot('cards')
      await read("document.querySelector('[data-effect=Snowfall]').dispatchEvent(new PointerEvent('pointerover',{bubbles:true}))")
      await wait(q('.fx-card .fx-preview') + '?.width > 0')
      assert.equal(await read('!!' + scene), false)
      await read("document.querySelector('[data-effect=Snowfall]').dispatchEvent(new PointerEvent('pointerout',{bubbles:true}))")
      await wait('!' + q('.fx-preview'))
      const names = await read("Array.from(document.querySelectorAll('[data-effect]'), x=>x.dataset.effect)")
      assert.equal(names.length, 12)
      const lit = canvas => '(()=>{const c=' + canvas + '; if(!c?.width)return false; const sample=document.createElement("canvas");sample.width=240;sample.height=130; const ctx=sample.getContext("2d");ctx.drawImage(c,0,0,240,130);return ctx.getImageData(0,0,240,130).data.some((v,i)=>i%4===3&&v>2)})()'
      for (const kind of names.slice(0, -1)) {
        await click('[data-effect="'+kind+'"]')
        await wait(lit(q('.fx-preview')))
        assert.equal(await read('!!' + scene), false)
        const toggle = '.fx-settings > .fx-tools input[type=checkbox]'
        const back = '.fx-settings > .fx-tools button:first-child'
        const control = '.fx-check[aria-label="'+kind+'"]'
        assert.equal(await read(q(toggle)+'.checked'), false)
        assert.equal(await read("document.querySelectorAll('.fx-preview').length"), 1)
        if (kind === 'Aurora') {
          const scroller = q('.settings-content')
          const stage = q('.fx-stage')
          const slider = q('.fx-range input')
          const value = await read(slider + '.value')
          const rect = await read(slider + '.getBoundingClientRect().toJSON()')
          page.debugger.attach('1.3')
          try {
            await page.debugger.sendCommand('Input.dispatchMouseEvent', { type:'mouseWheel',
              x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2), deltaX:0, deltaY:120 })
            await wait(scroller + '.scrollTop > 0 && ' + scroller + '.scrollTop < 110')
            await wait(scroller + '.scrollTop >= 115')
            assert.equal(await read(slider + '.value'), value)
          } finally { page.debugger.detach() }
          await read(scroller + '.scrollTop = 320')
          await wait('Math.abs(' + stage + '.getBoundingClientRect().top - ' + scroller + '.getBoundingClientRect().top) < 1')
          await read(scroller + '.scrollTop = 0')
          await wait(lit(q('.fx-preview')))
        }
        if (kind === 'Sakura') {
          await read(`(()=>{const el=document.querySelector('.fx-range input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,75);el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
          await delay(300)
          assert.equal((await settings()).mix.layers.Sakura.count, 75)
          if (process.env.LUMEN_FX_SHOTS) {
            const original = win.getSize()
            win.setSize(1700, 1360)
            await delay(400)
            await shot('editor')
            win.setSize(...original)
            await delay(250)
          }
          const exact = q('.fx-range .fx-number')
          await read(exact + '.focus()')
          await delay(80)
          await page.insertText('83')
          await read(exact + '.blur()')
          await wait(q('.fx-range input[type=range]') + '.value === "83"')
          assert.equal(await read('!!' + scene), false)
          for (const mode of ['accent','artwork','single','multiple','original']) {
            await read(`(()=>{const el=document.querySelector('.fx-settings > .fx-tools select');el.value='${mode}';el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
            await wait(lit(q('.fx-preview')))
            await delay(65)
            assert.equal((await settings()).mix.layers.Sakura.palette,mode)
          }
          for (const key of ['cursor','repel','recolor','seasons']) await click('[data-fx-option="'+key+'"]')
          await delay(160)
          const mix = (await settings()).mix
          assert.ok(mix.cursor && mix.repel && mix.recolor && mix.seasons)
          await read("window.dispatchEvent(new PointerEvent('pointermove',{clientX:440,clientY:180}))")
          await click('[data-fx-option="seasons"]')
          await click('.fx-settings > button')
          await delay(150)
          assert.equal((await settings()).mix.layers.Sakura.count,46)
        }
        assert.equal((await settings()).mix.layers[kind].enabled, false)
        await click(back)
        await click(control)
        await wait(lit(scene))
        await wait(q(control+'[aria-pressed=true] .lucide-minus'))
        assert.equal(await read('getComputedStyle('+scene+').pointerEvents'), 'none')
        assert.equal(await read("!!document.querySelector('.fx-preview')"), false)
        await click('[data-effect="'+kind+'"]')
        await wait(q(toggle)+'.checked')
        await click(toggle)
        await wait('!' + scene)
        await wait(lit(q('.fx-preview')))
        await click(toggle)
        await wait(lit(scene))
        await click(back)
        await wait(q(control+'[aria-pressed=true]'))
        await click(control)
        await wait('!' + scene)
        await wait(q(control+'[aria-pressed=false] .lucide-plus'))
      }
      console.log('PASS · 11 live previews, layers, None and independent controls')
      const presets = await read("Array.from(document.querySelectorAll('[data-preset]'),x=>x.dataset.preset)")
      for (const name of presets) {
        await click('[data-preset="'+name+'"]')
        await delay(140)
        await wait(lit(scene))
      }
      await click('[data-preset="Sakura Night"]')
      await delay(150)
      if (process.env.LUMEN_FX_SHOTS) {
        const original = win.getSize()
        win.setSize(1870, 1360)
        await delay(550)
        await shot('gallery')
        win.setSize(...original)
        await delay(250)
      }
      const beforeEdit = (await settings()).mix
      await click('[data-effect="Rain"]')
      await wait(lit(q('.fx-preview')))
      await wait(lit(scene))
      await click('.fx-settings > .fx-tools button:first-child')
      assert.deepEqual((await settings()).mix, beforeEdit)
      assert.equal(await read("document.querySelectorAll('.fx-check[aria-pressed=true]').length"),2)
      await click('.fx-tools .primary')
      await delay(250)
      assert.equal((await settings()).presets.length, 1)
      const file = join(profile, 'effect.lumeneffects')
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
      await read("window.lumen.settings().then(s=>window.lumen.exportEffects(s.effects.presets[0]))")
      assert.deepEqual(await read('window.lumen.importEffects()'), (await settings()).presets[0])
      const action = word => read(`[...document.querySelectorAll('.fx-tools button')].find(b=>b.textContent===${JSON.stringify(word)}).click()`)
      await action('Дублировать')
      await delay(150)
      assert.equal((await settings()).presets.length,2)
      await read(`(()=>{const el=document.querySelector('.fx-tools input.select');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Night');el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
      await action('Переименовать')
      await delay(150)
      assert.equal((await settings()).presets[1].name,'Night')
      await read("window.confirm=()=>true;true")
      await action('Удалить')
      await delay(150)
      assert.equal((await settings()).presets.length,1)
      const display = (i,value) => read(`(()=>{const el=document.querySelectorAll('.fx-settings .settings-row select')[${i}];el.value='${value}';el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
      await display(0,'full')
      await wait('!'+scene)
      await display(0,'main')
      await display(1,'above')
      await wait(scene+'?.dataset.layer==="above"')
      await click('#enter-fullscreen')
      await wait(q('.full-player'))
      assert.equal(await read('!!'+scene),false)
      await click('#exit-fullscreen')
      await wait('!'+q('.full-player'))
      await wait(scene+'?.width>0')
      await category('appearance')
      for (const id of ['monochrome','light','lumen-default']) {
        await click('input[name=lumen-theme][value="'+id+'"]')
        await wait("document.documentElement.dataset.theme === '"+id+"'")
        await wait(lit(scene))
        assert.ok((await settings()).mix.layers.Sakura.enabled)
      }
      await category('effects')
      await click('[data-preset="Northern Lights"]')
      await click('.nav-item[aria-label="Главная"]')
      await delay(500)
      await shot('aurora')
      await click('#enter-fullscreen')
      await wait(q('.full-player .fx-scene') + '?.width > 0')
      await delay(500)
      await shot('fullscreen')
      await click('#exit-fullscreen')
      await wait('!'+q('.full-player'))
      await click('.nav-item[aria-label="Настройки"]')
      await category('effects')
      for (const k of names.slice(0,-1)) if (k !== 'Aurora') await click('.fx-check[aria-label="'+k+'"]')
      await delay(300)
      await read(`(()=>{
        const original=CanvasRenderingContext2D.prototype.clearRect
        window.framesFX=[]
        CanvasRenderingContext2D.prototype.clearRect=function(...args){
          if(this.canvas.classList.contains('fx-scene')){
            const start=performance.now()
            queueMicrotask(()=>window.framesFX.push([start,performance.now()-start]))
          }
          return original.apply(this,args)
        }
      })()`)
      await category('motion')
      await click('#motion-follow-system')
      if (await read("matchMedia('(prefers-reduced-motion: reduce)').matches")) await wait(scene+'?.width===0')
      await click('#motion-follow-system')
      await wait(scene+'?.width>0')
      await click('#motion-enabled')
      await wait('!'+scene)
      await click('#motion-enabled')
      await wait(scene+'?.width>0')
      for (const [width,height,mode] of [[960,640,'performance'],[1366,768,'standard'],[1920,1080,'standard'],[2560,1440,'ultra'],[1280,720,'custom']]) {
        win.setContentSize(width,height)
        await click('.motion-mode input[value="'+mode+'"]')
        await delay(500)
        await read('window.framesFX.length=0')
        await delay(1750)
        const frames = await read('window.framesFX')
        assert.ok(frames.length>10)
        const times=frames.map(f=>f[1]).sort((a,b)=>a-b)
        const fps=(frames.length-1)*1000/(frames.at(-1)[0]-frames[0][0])
        console.log('All layers',mode,await read('[innerWidth,innerHeight]'),'fps',fps.toFixed(1),'draw ms median/p95',times[Math.floor(times.length*.5)],times[Math.floor(times.length*.95)])
        if(mode==='performance')assert.ok(fps<31)
        if(mode==='standard')assert.ok(fps<61)
      }
      await click('.motion-mode input[value="standard"]')
      win.minimize()
      await wait("document.documentElement.hasAttribute('data-motion-hidden')")
      await delay(200)
      const stopped = await read('window.framesFX.length')
      await delay(350)
      assert.equal(await read('window.framesFX.length'),stopped)
      win.restore()
      await wait('window.framesFX.length>'+stopped)
      await category('effects')
      await click('[data-preset="Sakura Night"]')
      await delay(300)
      console.log('PASS · Presets, import/export, fullscreen, Motion, minimize and resume')
      app.quit()
    } catch (error) { console.error(error); app.exit(1) }
  })
})
await import('../dist/main/index.mjs')
