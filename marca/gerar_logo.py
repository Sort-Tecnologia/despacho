# Gera o logo do Vapt em SVG com o texto em traço (Outfit Bold convertida em curvas: abre em qualquer programa
# sem a fonte instalada). Uso: python marca/gerar_logo.py <caminho da outfit-latin-700-normal.woff2>
# Saída em marca/logo/: ícone, horizontal, vertical, em versões positiva, negativa e uma cor.
import sys, os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

FONTE = sys.argv[1]
SAIDA = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'logo')
os.makedirs(SAIDA, exist_ok=True)

TINTA, BRANCO = '#0d0422', '#ffffff'
LARANJA_A, LARANJA_B = '#ffb02e', '#ff5c1a'

f = TTFont(FONTE)
gs = f.getGlyphSet()
cmap = f.getBestCmap()
UPM = f['head'].unitsPerEm
X_ALTURA = f['OS/2'].sxHeight or 0.5 * UPM


def palavra(texto, tamanho, x0, linha_base, rastreio=-0.035):
    """Caminho SVG do texto, em traço, com a linha de base em `linha_base`. Devolve (path d, largura, caixa)."""
    escala = tamanho / UPM
    caneta = SVGPathPen(gs)
    caixa = BoundsPen(gs)
    x = 0.0
    for ch in texto:
        nome = cmap[ord(ch)]
        g = gs[nome]
        t = (escala, 0, 0, -escala, x0 + x * escala, linha_base)
        g.draw(TransformPen(caneta, t))
        g.draw(TransformPen(caixa, t))
        x += g.width + rastreio * UPM
    largura = (x - rastreio * UPM) * escala
    return caneta.getCommands(), largura, caixa.bounds


def icone(x, y, lado, fundo='grad', marca=TINTA, gid='vg'):
    """O símbolo: quadrado arredondado com o V de visto e dois traços de velocidade (desenho em grade 32)."""
    s = lado / 32
    if fundo == 'grad':
        defs = f'<linearGradient id="{gid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{LARANJA_A}"/><stop offset="1" stop-color="{LARANJA_B}"/></linearGradient>'
        preench = f'url(#{gid})'
    else:
        defs, preench = '', fundo
    corpo = (f'<g transform="translate({x} {y}) scale({s})">'
             f'<rect width="32" height="32" rx="9" fill="{preench}"/>'
             f'<path d="M12.6 11.2l4.6 10.3 6.3-14.4" fill="none" stroke="{marca}" stroke-width="3.3" stroke-linecap="round" stroke-linejoin="round"/>'
             f'<path d="M5.6 13.4h4.2M7.2 18h3.4" fill="none" stroke="{marca}" stroke-width="2.5" stroke-linecap="round"/></g>')
    return defs, corpo


def svg(largura, altura, defs, corpo, fundo=None):
    bg = f'<rect width="100%" height="100%" fill="{fundo}"/>' if fundo else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {largura:.1f} {altura:.1f}" width="{largura:.0f}" height="{altura:.0f}">'
            f'<defs>{defs}</defs>{bg}{corpo}</svg>')


def horizontal(cor_texto, icone_fundo='grad', icone_marca=TINTA, fundo=None, margem=24, texto='vapt'):
    lado = 120
    # com maiúscula, o nome fica menor: a altura do V acompanha a do ícone
    tamanho = lado * (1.02 if texto.islower() else 0.9)
    # a altura-x do texto fica centrada no ícone
    base = margem + lado / 2 + (X_ALTURA * tamanho / UPM) / 2
    x_txt = margem + lado + lado * 0.22
    d, larg, cx = palavra(texto, tamanho, x_txt, base)
    altura = max(margem * 2 + lado, cx[3] + margem)
    defs, ic = icone(margem, margem, lado, icone_fundo, icone_marca)
    return svg(x_txt + larg + margem, altura, defs, ic + f'<path d="{d}" fill="{cor_texto}"/>', fundo)


def vertical(cor_texto, icone_fundo='grad', icone_marca=TINTA, fundo=None, margem=24, texto='vapt'):
    lado = 160
    tamanho = lado * (0.9 if texto.islower() else 0.78)
    d0, larg, cx = palavra(texto, tamanho, 0, 0)
    w = max(lado, larg) + margem * 2
    x_ic = (w - lado) / 2
    base = margem + lado + lado * 0.16 - cx[1]  # topo do "t" logo abaixo do ícone
    d, larg, cx = palavra(texto, tamanho, (w - larg) / 2, base)
    defs, ic = icone(x_ic, margem, lado, icone_fundo, icone_marca)
    return svg(w, cx[3] + margem, defs, ic + f'<path d="{d}" fill="{cor_texto}"/>', fundo)


def so_icone(icone_fundo='grad', icone_marca=TINTA, lado=512):
    defs, ic = icone(0, 0, lado, icone_fundo, icone_marca)
    return svg(lado, lado, defs, ic)


def so_palavra(cor):
    d, larg, cx = palavra('vapt', 200, 0, 0)
    m = 16
    d, larg, cx = palavra('vapt', 200, m - cx[0], m - cx[1])
    return svg(cx[2] + m, cx[3] + m, '', f'<path d="{d}" fill="{cor}"/>')


arquivos = {
    'vapt-icone.svg': so_icone(),
    'vapt-icone-tinta.svg': so_icone(TINTA, BRANCO),
    'vapt-icone-branco.svg': so_icone(BRANCO, TINTA),
    'vapt-horizontal.svg': horizontal(TINTA),
    'vapt-horizontal-negativa.svg': horizontal(BRANCO, fundo=None),
    'vapt-horizontal-tinta.svg': horizontal(TINTA, TINTA, BRANCO),
    'vapt-horizontal-branca.svg': horizontal(BRANCO, BRANCO, TINTA),
    'vapt-vertical.svg': vertical(TINTA),
    'vapt-vertical-negativa.svg': vertical(BRANCO),
    'Vapt-nome-horizontal.svg': horizontal(TINTA, texto='Vapt'),
    'Vapt-nome-horizontal-negativa.svg': horizontal(BRANCO, texto='Vapt'),
    'Vapt-nome-vertical.svg': vertical(TINTA, texto='Vapt'),
    'Vapt-nome-vertical-negativa.svg': vertical(BRANCO, texto='Vapt'),
    'vapt-palavra.svg': so_palavra(TINTA),
    'vapt-palavra-branca.svg': so_palavra(BRANCO),
}
for nome, conteudo in arquivos.items():
    with open(os.path.join(SAIDA, nome), 'w', encoding='utf-8') as a:
        a.write(conteudo)
print('\n'.join(arquivos))
