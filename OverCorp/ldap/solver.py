# solver.py
# Uso:
#   python3 solver.py output.binm recovered.txt

from Crypto.Cipher import AES, ARC4
from Crypto.Util.Padding import unpad
import struct
import sys

RC4_KEY = b"OVERCORP-RTC-2026"

def read_u32(data, offset):
    return struct.unpack_from("<I", data, offset)[0], offset + 4

def xor_crypt(data, key):
    return bytes(b ^ key for b in data)

def main():
    if len(sys.argv) != 3:
        print("Uso: python3 solver.py output.binm recovered.txt")
        return

    input_path = sys.argv[1]
    output_path = sys.argv[2]

    with open(input_path, "rb") as f:
        blob = f.read()

    offset = 0

    magic = blob[offset:offset + 4]
    offset += 4

    if magic != b"BINM":
        raise ValueError("Magic inválido. No es un archivo BINM.")

    version, offset = read_u32(blob, offset)

    iv_len, offset = read_u32(blob, offset)
    iv = blob[offset:offset + iv_len]
    offset += iv_len

    enc_key_len, offset = read_u32(blob, offset)
    encrypted_aes_key = blob[offset:offset + enc_key_len]
    offset += enc_key_len

    xor_key = blob[offset]
    offset += 1

    payload_len, offset = read_u32(blob, offset)
    encrypted_payload = blob[offset:offset + payload_len]

    aes_key = ARC4.new(RC4_KEY).decrypt(encrypted_aes_key)

    aes_ciphertext = xor_crypt(encrypted_payload, xor_key)

    cipher = AES.new(aes_key, AES.MODE_CBC, iv)
    plaintext = unpad(cipher.decrypt(aes_ciphertext), AES.block_size)

    with open(output_path, "wb") as f:
        f.write(plaintext)

    print("[+] Archivo descifrado correctamente")
    print(f"[+] Version: {version}")
    print(f"[+] Salida: {output_path}")
    print()
    print(plaintext.decode(errors="replace"))

if __name__ == "__main__":
    main()
