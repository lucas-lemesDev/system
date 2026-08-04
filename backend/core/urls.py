from django.contrib import admin
from django.urls import include, path
from django.urls.resolvers import URLPattern
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.routers import DefaultRouter
from rest_framework.views import APIView
from clinic.views import (
    UsuarioViewSet,
    ProfissionalViewSet,
    ServicoViewSet,
    SalaViewSet,
    PacienteViewSet,
    AgendamentoViewSet,
    PagamentoViewSet,
    HealthCheckView,
)


class PublicDefaultRouter(DefaultRouter):
    def get_api_root_view(self, api_urls=None):
        api_urls = api_urls or self.urls

        class APIRoot(APIView):
            permission_classes = [permissions.AllowAny]

            def get(self, request, *args, **kwargs):
                return Response(
                    {
                        "message": "Conexão estabelecida com a API Django.",
                        "endpoint": request.build_absolute_uri(request.path),
                    }
                )

        return APIRoot.as_view()


router = PublicDefaultRouter()
router.register(r"usuarios", UsuarioViewSet)
router.register(r"profissionais", ProfissionalViewSet)
router.register(r"servicos", ServicoViewSet)
router.register(r"salas", SalaViewSet)
router.register(r"pacientes", PacienteViewSet)
router.register(r"agendamentos", AgendamentoViewSet)
router.register(r"pagamentos", PagamentoViewSet)

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include(router.urls)),
    path("api/auth/", include("rest_framework.urls", namespace="rest_framework")),
    path("api/token-auth/", include("clinic.urls")),
    path("api/health/", HealthCheckView.as_view(), name="health_check"),
]
