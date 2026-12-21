"""
services/envanter/grpc_server.py  -  Envanter servisinin gRPC arayüzü (port 50051)

REST servisiyle (main.py) AYNI iş mantığını kullanır: ayrı bir kopya yoktur,
böylece stok kuralları iki protokolde de tutarlı kalır.

1) Bir kez, services/envanter klasöründe stub dosyalarını üret:
       python -m grpc_tools.protoc -I../../proto --python_out=. --grpc_python_out=. ../../proto/envanter.proto
   (envanter_pb2.py ve envanter_pb2_grpc.py oluşur; bunları commit etme)

2) Sunucuyu çalıştır (REST servisinden ayrı bir terminalde):
       python grpc_server.py
"""
import os
from concurrent import futures

import grpc
from fastapi import HTTPException
from pydantic import ValidationError

import envanter_pb2
import envanter_pb2_grpc
import main as servis  # REST servisinin fonksiyonlarını yeniden kullanır

PORT = os.getenv("GRPC_PORT", "50051")

# REST hata kodu -> gRPC durum kodu
HTTP_GRPC = {
    404: grpc.StatusCode.NOT_FOUND,
    409: grpc.StatusCode.FAILED_PRECONDITION,
    422: grpc.StatusCode.INVALID_ARGUMENT,
}


def hata_yonet(context, hata):
    """Servis hatalarını gRPC durum koduna çevirir (context.abort istisna fırlatır)."""
    if isinstance(hata, HTTPException):
        context.abort(HTTP_GRPC.get(hata.status_code, grpc.StatusCode.INTERNAL), str(hata.detail))
    if isinstance(hata, ValidationError):
        ilk = hata.errors()[0]
        alan = ".".join(str(p) for p in ilk["loc"])
        context.abort(grpc.StatusCode.INVALID_ARGUMENT, f"Geçersiz istek ({alan}): {ilk['msg']}")
    context.abort(grpc.StatusCode.INTERNAL, "Beklenmeyen hata")


class EnvanterServicer(envanter_pb2_grpc.EnvanterServiceServicer):
    def StokListele(self, request, context):
        try:
            liste = servis.stok_listele(
                warehouseId=request.warehouse_id or None,
                product=request.product or None,
                limit=min(request.limit or 50, 200),
            )
        except Exception as e:
            hata_yonet(context, e)
        return envanter_pb2.StokListesi(
            kalemler=[
                envanter_pb2.StokKalemi(
                    id=d["_id"],
                    warehouse_id=d["warehouseId"],
                    product=d["product"],
                    quantity=d["quantity"],
                    reserved_quantity=d["reservedQuantity"],
                    available=d["available"],
                )
                for d in liste
            ]
        )

    def RezervasyonOlustur(self, request, context):
        try:
            govde = servis.RezervasyonOlustur(
                requestId=request.request_id,
                warehouseId=request.warehouse_id,
                product=request.product,
                quantity=request.quantity,
                ttlMinutes=request.ttl_minutes or 15,
            )
            sonuc = servis.rezervasyon_olustur(govde)
        except Exception as e:
            hata_yonet(context, e)
        return envanter_pb2.RezervasyonYaniti(id=sonuc["id"], expires_at=sonuc["expiresAt"])

    def RezervasyonBirak(self, request, context):
        try:
            sonuc = servis.rezervasyon_birak(request.id)
        except Exception as e:
            hata_yonet(context, e)
        return envanter_pb2.RezervasyonDurumu(id=sonuc["id"], status=sonuc["status"])


def serve():
    sunucu = grpc.server(futures.ThreadPoolExecutor(max_workers=10))
    envanter_pb2_grpc.add_EnvanterServiceServicer_to_server(EnvanterServicer(), sunucu)
    sunucu.add_insecure_port(f"0.0.0.0:{PORT}")
    sunucu.start()
    print(f"Envanter gRPC sunucusu çalışıyor: 127.0.0.1:{PORT}")
    sunucu.wait_for_termination()


if __name__ == "__main__":
    serve()
