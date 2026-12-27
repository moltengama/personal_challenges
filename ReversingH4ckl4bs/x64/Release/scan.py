import pefile
import sys

def analyze_sections(executable_path):
    try:
        pe = pefile.PE(executable_path, fast_load=True)
        print(f"\n[+] Analizando: {executable_path}")
        print(f"[+] Secciones totales: {pe.FILE_HEADER.NumberOfSections}\n")

        secciones_buscadas = [".kazuma", ".megumin", ".aqua", ".darkness"]
        encontradas = 0

        for section in pe.sections:
            nombre = section.Name.decode('utf-8', errors='ignore').rstrip('\x00')
            if nombre in secciones_buscadas:
                encontradas += 1
                data = section.get_data()
                print(f"✅ SECCIÓN ENCONTRADA: {nombre}")
                print(f"   Tamaño en disco : {section.SizeOfRawData} bytes")
                print(f"   Tamaño virtual  : {section.Misc_VirtualSize} bytes")
                print(f"   Atributos (hex) : {section.Characteristics:08x}")
                # Mostrar los primeros 256 bytes o todo si es pequeño
                limite = min(len(data), 256)
                print(f"   Contenido (hex, primeros {limite} bytes):")
                # Formateo bonito: 16 bytes por línea
                for i in range(0, limite, 16):
                    chunk = data[i:i+16]
                    hexa = ' '.join(f'{b:02x}' for b in chunk)
                    ascii_repr = ''.join(chr(b) if 32 <= b < 127 else '.' for b in chunk)
                    print(f"     {i:04x}: {hexa:<47} {ascii_repr}")
                if len(data) > limite:
                    print(f"     ... (y {len(data)-limite} bytes más)")
                print("-" * 60)
            else:
                # Opcional: listar las secciones normales con un preview
                print(f"   Sección normal: {nombre} (primeros 16 bytes: {section.get_data()[:16].hex(' ')})")

        if encontradas == 0:
            print("❌ No se encontró ninguna de las secciones buscadas.")
            print("   Posibles causas: el enlazador las eliminó (optimización) o el binario no se recompiló.")
        else:
            print(f"✅ Se encontraron {encontradas} sección(es) personalizada(s).")

    except Exception as e:
        print(f"[-] Error: {e}")

if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Uso: python scan.py <ejecutable.exe>")
    else:
        analyze_sections(sys.argv[1])
